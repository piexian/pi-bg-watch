# pi-bg-watch

[English](./README_EN.md) | 中文

pi 编码代理的后台任务生命周期管理扩展。

监控后台进程，进程退出时自动通知会话——无需轮询。设计借鉴 grok-build 的任务管理和 Claude Code 的 BashOutput/KillBash 模式。

## 功能

| Action | 说明 |
|--------|------|
| `watch` | 给一个正在运行的后台 PID 挂上完成通知 |
| `list` | 列出所有监控中的任务及实时状态 |
| `status` | 详细信息：进程存活、运行时长、watcher 健康状态 |
| `output` | 按需读取进度源（日志尾部 / heartbeat / tmux，不必等完成） |
| `cancel` | 取消监控（目标进程继续运行） |
| `kill` | 终止目标进程（SIGTERM → 宽限期 → SIGKILL） |

**TUI 集成**：底部状态栏静态显示 `● 2 bg tasks running`；编辑器上方 widget 使用主题 accent 动画，默认收起为单行标题（`⠋ ▸ bg-watch · 2/2 running`），展开后列出活跃任务及运行时长（最多 12 行）。fullscreen 点击标题行展开/收起整个列表、点击任务行展开/收起单条最多 3 行进度摘要；`Ctrl+Shift+B` 在“单行收起 → 任务列表 → 全部摘要”三态循环，`Ctrl+Shift+PgUp/PgDn` 滚动。

**日志面板**：`/bg-watch logs <pid>` 打开面板，`↑↓`/`PgUp`/`PgDn`/`Home`/`End` 滚动，上滚暂停跟随、`End` 恢复，`Esc`/`q` 关闭；标题与提示固定，每秒刷新。

**有界读取**：日志尾部最多读 32 KiB；`output` 默认 30 行、最多 1000 行，面板最多 80 行，完成摘要最多 20 行；清理控制字符，超长单行标记截断。

**非 TUI**：RPC 模式保留最多 12 行的字符串 widget；print/json 模式无 UI，仅在用户要求时用 `bg_watch output` 查看进度。

**自动恢复**：如果 watcher 异常退出（崩溃/重启）或进程在会话中断期间结束，重新 watch 同一 PID 时会自动清理残留状态并补发遗漏的完成通知。

## 安装

```bash
pi install npm:pi-bg-watch
```

或从 git 安装：

```bash
pi install git:github.com/piexian/pi-bg-watch
```

或克隆到本地后添加到 settings：

```bash
git clone https://github.com/piexian/pi-bg-watch ~/.pi/agent/extensions/pi-bg-watch
```

## 用法

### 工具调用（由 agent 自动使用）

```
# 启动后台进程后挂监控：
bg_watch({ action: "watch", pid: 12345, label: "npm build", log_file: "/tmp/build.log" })
bg_watch({ action: "watch", pid: 12345, label: "job", progress_source: { type: "heartbeat", path: "/tmp/job.json" } })
bg_watch({ action: "watch", pid: 12345, label: "shell", progress_source: { type: "tmux", target: "build:0.0" } })

# 查看进度（仅在用户主动要求时）：
bg_watch({ action: "output", pid: 12345 })

# 取消监控：
bg_watch({ action: "cancel", pid: 12345 })

# 终止进程：
bg_watch({ action: "kill", pid: 12345 })
```

`progress_source` 可选，未设置时使用 `log_file`。heartbeat JSON：`state` / `phase` / `message` / `progress`(0-1) / `updatedAt`（毫秒时间戳或 ISO）；生产者用临时文件 + rename 写入。缺失或解析失败会降级提示，不视为任务失败。

### 斜杠命令

```
/bg-watch list
/bg-watch watch 12345 my build task
/bg-watch status 12345
/bg-watch logs 12345
/bg-watch cancel 12345
/bg-watch kill 12345
/bg-watch 12345 my task        # 简写（兼容旧用法）
```

## 工作原理

1. `watch` 生成一个 **detached watcher 子进程**，每 3s 通过 `kill(pid, 0)` 轮询目标 PID 存活状态
2. 目标退出后，watcher 写入 `.done.json` 状态文件并自毁
3. 扩展的 checker（2s 间隔）消费 done 文件，通过 `pi.sendMessage(msg, { deliverAs: "steer", triggerTurn: true })` 注入完成消息
4. Agent 收到系统消息后自动处理——无需用户输入

状态文件默认存放在 `~/.pi/agent/bg-watch/`；需要隔离运行时可通过 `PI_BG_WATCH_STATE_DIR` 指定其他目录。

## 防轮询设计

工具描述和 prompt guidelines 明确指示 agent 在挂上监控后**禁止轮询**。完成通知由系统自动推送，节省 token 且不阻塞对话。

## 环境要求

- pi coding agent / pi-tui >= 1.5.0
- Linux 或 macOS（使用 `process.kill(pid, 0)` 检测存活）

## 许可证

MIT
