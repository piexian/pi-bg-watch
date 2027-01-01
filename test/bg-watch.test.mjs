import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const stateDir = await mkdtemp(join(tmpdir(), "pi-bg-watch-test-"));
process.env.PI_BG_WATCH_STATE_DIR = stateDir;

const {
	default: installExtension,
	atomicWriteJson,
	cleanupStaleRecords,
	CORRUPT_GRACE_MS,
	createDoneChecker,
	DONE_RETENTION_MS,
} = await import("../extensions/bg-watch.ts");

const filePath = (name) => join(stateDir, name);

async function writeJson(name, value) {
	await mkdir(stateDir, { recursive: true });
	atomicWriteJson(filePath(name), value);
}

async function exists(path) {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
}

async function waitFor(predicate, timeoutMs = 12_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (predicate()) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	assert.fail("等待异步条件超时");
}

function createFakePi() {
	const tools = new Map();
	const handlers = new Map();
	const messages = [];
	return {
		tools,
		handlers,
		messages,
		registerShortcut() {},
		registerTool(tool) { tools.set(tool.name, tool); },
		registerCommand() {},
		on(event, handler) { handlers.set(event, handler); },
		sendMessage(message, options) { messages.push({ message, options }); },
	};
}

async function startSession(pi, sessionId, sessionFile) {
	await pi.handlers.get("session_start")({}, {
		hasUI: false,
		mode: "rpc",
		sessionManager: {
			getSessionId: () => sessionId,
			getSessionFile: () => sessionFile,
		},
		ui: {},
	});
}

async function getDeadPid() {
	const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
	const pid = child.pid;
	assert.ok(pid);
	await once(child, "exit");
	return pid;
}

test("bg_watch schema removes quiet and watched processes always send steer completion", async () => {
	await rm(stateDir, { recursive: true, force: true });
	const pi = createFakePi();
	installExtension(pi);
	await startSession(pi, "e2e-session", "/tmp/pi-bg-watch-session.json");

	const tool = pi.tools.get("bg_watch");
	assert.ok(tool);
	assert.equal(tool.parameters.properties.quiet, undefined);

	const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 300)"], { stdio: "ignore" });
	const pid = child.pid;
	assert.ok(pid);
	await tool.execute("test", { action: "watch", pid, label: "短命子进程", quiet: true });

	const state = JSON.parse(await readFile(filePath(`${pid}.json`), "utf8"));
	assert.equal(state.ownerPid, process.pid);
	assert.equal(typeof state.watcherPid, "number");
	assert.deepEqual((await readdir(stateDir)).filter((name) => name.endsWith(".tmp")), []);

	await once(child, "exit");
	await waitFor(() => pi.messages.length === 1);
	assert.equal(pi.messages[0].message.customType, "bg-watch-done");
	assert.equal(pi.messages[0].options.deliverAs, "steer");
	assert.equal(pi.messages[0].options.triggerTurn, true);
	assert.equal((await readdir(stateDir)).some((name) => name === `${pid}.done.json`), false);
	assert.equal((await readdir(stateDir)).some((name) => name === `${pid}.json`), false);

	pi.handlers.get("session_shutdown")();
});

test("cleanupStaleRecords preserves live owners and recent done files", async () => {
	await rm(stateDir, { recursive: true, force: true });
	const deadPid = await getDeadPid();

	await writeJson("live-owner.done.json", {
		pid: deadPid,
		label: "live owner",
		sessionId: "other",
		ownerPid: process.pid,
		startedAt: Date.now() - 1000,
		finishedAt: Date.now(),
		exitCode: 0,
	});
	await writeJson("recent-done.done.json", {
		pid: deadPid,
		label: "recent",
		sessionId: "other",
		ownerPid: deadPid,
		startedAt: Date.now() - 1000,
		finishedAt: Date.now(),
		exitCode: 0,
	});

	cleanupStaleRecords("current", stateDir);
	assert.equal(await exists(filePath("live-owner.done.json")), true);
	assert.equal(await exists(filePath("recent-done.done.json")), true);
});

test("cleanupStaleRecords removes expired done files, timed-out records, and old temporary data", async () => {
	await rm(stateDir, { recursive: true, force: true });
	const deadPid = await getDeadPid();
	const old = Date.now() - DONE_RETENTION_MS - 1000;

	await writeJson("expired.done.json", {
		pid: deadPid,
		label: "expired",
		sessionId: "other",
		ownerPid: deadPid,
		startedAt: old,
		finishedAt: old,
		exitCode: null,
	});
	await writeJson("timed-out.done.json", {
		pid: process.pid,
		label: "timed out while target still alive",
		sessionId: "other",
		ownerPid: deadPid,
		startedAt: old,
		finishedAt: old,
		exitCode: null,
		timedOut: true,
	});

	const freshCorrupt = filePath("fresh.json");
	const oldCorrupt = filePath("old.json");
	const freshTmp = filePath("fresh.tmp");
	const oldTmp = filePath("old.tmp");
	await writeFile(freshCorrupt, "{", "utf8");
	await writeFile(oldCorrupt, "{", "utf8");
	await writeFile(freshTmp, "partial", "utf8");
	await writeFile(oldTmp, "partial", "utf8");
	const oldMtime = new Date(Date.now() - CORRUPT_GRACE_MS - 1000);
	await utimes(oldCorrupt, oldMtime, oldMtime);
	await utimes(oldTmp, oldMtime, oldMtime);

	cleanupStaleRecords("current", stateDir);
	assert.equal(await exists(filePath("expired.done.json")), false);
	assert.equal(await exists(filePath("timed-out.done.json")), false);
	assert.equal(await exists(freshCorrupt), true);
	assert.equal(await exists(freshTmp), true);
	assert.equal(await exists(oldCorrupt), false);
	assert.equal(await exists(oldTmp), false);
});

test("temporary session_start skips global cleanup", async () => {
	await rm(stateDir, { recursive: true, force: true });
	const deadPid = await getDeadPid();
	const old = Date.now() - DONE_RETENTION_MS - 1000;
	await writeJson("other-session.done.json", {
		pid: deadPid,
		label: "keep for resume",
		sessionId: "other",
		ownerPid: deadPid,
		startedAt: old,
		finishedAt: old,
		exitCode: null,
	});

	const pi = createFakePi();
	installExtension(pi);
	await startSession(pi, "temporary-session", undefined);
	assert.equal(await exists(filePath("other-session.done.json")), true);
	pi.handlers.get("session_shutdown")();
});

test("done checker drains a record created while another notification is awaiting", async () => {
	const active = [{ pid: 101, label: "A", startedAt: 0 }];
	const queue = [{ pid: 1, label: "A", startedAt: 0, finishedAt: 1 }];
	const notified = [];
	const checker = createDoneChecker({
		consumeDone: () => queue.splice(0),
		notifyDone: async (done) => {
			notified.push(done.pid);
			if (done.pid === 1) {
				active.length = 0;
				queue.push({ pid: 2, label: "B", startedAt: 0, finishedAt: 2 });
				await new Promise((resolve) => setImmediate(resolve));
			}
		},
		listActive: () => active,
		hasPendingDone: () => queue.length > 0,
		refreshUI: () => {},
		intervalMs: 60_000,
	});

	await checker.tick();
	assert.deepEqual(notified, [1, 2]);
	checker.stop();
});

test("re-watching an exited PID does not steal another session's done file", async () => {
	await rm(stateDir, { recursive: true, force: true });
	const deadPid = await getDeadPid();
	await writeJson(`${deadPid}.done.json`, {
		pid: deadPid,
		label: "other session task",
		sessionId: "session-a",
		ownerPid: deadPid,
		startedAt: Date.now() - 1000,
		finishedAt: Date.now(),
		exitCode: 0,
	});

	const pi = createFakePi();
	installExtension(pi);
	await startSession(pi, "session-b", "/tmp/pi-bg-watch-session-b.json");

	const tool = pi.tools.get("bg_watch");
	assert.ok(tool);
	const result = await tool.execute("test", { action: "watch", pid: deadPid, label: "re-watch" });
	assert.equal(result.isError, true);
	assert.equal(pi.messages.length, 0);
	assert.equal(await exists(filePath(`${deadPid}.done.json`)), true);

	pi.handlers.get("session_shutdown")();
});

after(async () => {
	await rm(stateDir, { recursive: true, force: true });
});
