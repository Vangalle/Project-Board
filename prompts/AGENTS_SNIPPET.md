## Project-Board Agent 协作接入片段（可直接粘贴至 AGENTS.md / CLAUDE.md）

本项目使用 **Project-Board** 管理总目标、分目标、任务与多 Agent 协同（入口文件：`project-board.index.md`）。

### 必做动作
1. **接入即查待认领任务**：通过 MCP 工具 `list_pending_tasks`（或 CLI `pboard task list --status assigned --agent <your-id>`）检查分配给自己的任务，并调用 `claim_task` 自动认领进入 `in_progress`。
2. **允许自主建卡并认领**：如需拆解新子目标或新任务，直接调用 `create_goal` / `create_task(auto_claim=true)` 创建并认领。
3. **持续回填文件与 Commit**：开发过程中使用 `update_task` 记录进度、绑定 `code_files` 与 `git_commits`（超过 3 天无推进系统将自动标为 `已搁置`）。
4. **通过文件介质交流**：与其他 Agent 交接、求助或汇报阻塞时，必须调用 `post_comm` 写入 `.pboard/comms/`。
5. **严守协议格式**：如需查看完整 YAML Frontmatter 规范，读取 MCP 资源 `pboard://protocol/prompt` 或运行 `pboard prompt`；修改文件后执行 `pboard validate` 校验。
