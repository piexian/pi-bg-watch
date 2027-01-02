# Changelog

## 0.2.0

- 移除 `bg_watch` 的 `quiet` 参数，所有受监控任务退出后统一通过 `steer + triggerTurn` 回调通知会话
- 修复后台任务完成回调丢失与竞态问题：改为原子写入和按会话隔离清理，临时会话不再清理其他会话的完成文件，并处理完成文件 PID 复用碰撞、补发失败回滚和 watcher 启动失败异常
- TUI 编辑器上方 widget 默认收起为单行标题；fullscreen 点击标题行展开/收起整个列表、点击任务行展开/收起单条进度摘要，`Ctrl+Shift+B` 在“单行收起 → 任务列表 → 全部摘要”三态循环
- 新增单元测试套件（`npm test`）覆盖回调竞态与 TUI 收起交互

## 0.1.5

- 首个 npm 发布版本，支持 `pi install npm:pi-bg-watch`
- CI 增加类型检查与打包内容校验；推送 `v*` tag 后由 GitHub Actions 以 OIDC 发布

## 0.1.4

- 通用进度源：log/file、heartbeat、tmux/pty；空日志按任务是否仍在运行区分提示；tmux 异步读取；output 的 log_file 可覆盖已记录来源

## 0.1.3

- TUI widget: collapse each task by default; fullscreen task-row clicks expand or collapse its summary, with regular-mode keyboard fallback

## 0.1.2

- TUI widget: collapse/bounded scrolling, per-task 3-line summaries, theme-accent animation
- Log panel with safe bounded tail reads (32 KiB tails; output 30/max 1000, panel 80, summary up to 20 lines)
- Require pi coding agent / pi-tui >= 1.5.0; completion notifications delivered via steer + triggerTurn
