package protocol

import (
	"fmt"
	"strings"

	"github.com/Vangalle/Project-Board/internal/model"
)

// RenderAgentPrompt generates the complete canonical system prompt & file format specification
// so any coding agent can reliably read, create, claim, update, and hand off tasks.
func RenderAgentPrompt(proj model.ProjectIndex) string {
	stalledHours := proj.StalledAfterHours
	if stalledHours <= 0 {
		stalledHours = model.DefaultStalledAfterHours
	}
	boardDir := proj.BoardDir
	if boardDir == "" {
		boardDir = ".pboard"
	}

	var agentList strings.Builder
	if len(proj.Agents) > 0 {
		for _, a := range proj.Agents {
			agentList.WriteString(fmt.Sprintf("- `%s` (%s) — %s\n", a.ID, a.Name, a.Role))
		}
	} else {
		agentList.WriteString("- *(尚无预注册 Agent，可直接使用自定义 agent_id 接入)*\n")
	}

	return fmt.Sprintf(`# Project-Board Agent 协作与文件格式规范（硬协议）

你正在参与由 **Project-Board** 管理的基于 Agent 的协同项目：**%s**（ID: `+"`%s`"+`）。
本项目的看板、泳道、树图与漫威时间线均直接由本地 Markdown 文件实时渲染。**文件即唯一真相源（Single Source of Truth）**，也是各 Agent 之间交流信息的官方介质。

---

## 1. 目录范围与文件结构

- **项目范围根目录（Scope）**：由入口索引文件（`+"`project-board.index.md`"+`）的 `+"`scope`"+` 字段定义，默认即索引文件所在目录。
- **看板数据目录**：`+"`%s/`"+`
  - `+"`goals/<G-xxx>.md`"+`：项目分目标（支持 `+"`parent_goal`"+` 多层目标树 `+"`G → G → ...`"+` 与 `+"`inherits_from`"+` 漫威时间线继承分支/汇合）
  - `+"`tasks/<T-xxx>.md`"+`：具体任务卡（支持 `+"`parent_task`"+` 多层子任务拆分 `+"`T → T → ...`"+`，严格携带 YAML Frontmatter 与进度日志）
  - `+"`comms/<M-YYYYMMDD-HHMMSS-agent>.md`"+`：Agent 之间的交接、提问、认领通知与评审记录
  - `+"`architecture.md`"+`（及可选 `+"`architectures/*.md`"+`）：Mermaid 架构设计图，支持通过 `+"`nodes`"+` 字段与 Goal/Task 的 `+"`arch_nodes`"+` 字段双向联动开发进度着色

### 已注册 Agent
%s
---

## 2. 强制接入方式（优先顺序）

1. **优先使用 MCP 工具**（若已接入 `+"`pboard mcp`"+`）：调用 `+"`get_board`"+`、`+"`get_tree`"+`、`+"`list_pending_tasks`"+`、`+"`create_goal`"+`、`+"`update_goal`"+`、`+"`create_task`"+`、`+"`claim_task`"+`、`+"`update_task`"+`、`+"`complete_task`"+`、`+"`post_comm`"+`、`+"`list_comms`"+`。
2. **其次使用 CLI 命令**：`+"`pboard goal create --parent G-001 ...`"+`、`+"`pboard task create --parent T-001 ... --auto-claim`"+`、`+"`pboard task claim T-001 --agent <your-id>`"+`、`+"`pboard comm post ...`"+`。
3. **直接读写文件（兜底）**：严格遵守第 3 节 YAML Frontmatter 格式，修改后运行 `+"`pboard validate`"+` 确保零错误。

---

## 3. 严格文件格式规范

### 3.1 分目标文件：`+"`%s/goals/<G-xxx>.md`"+`

`+"```markdown"+`
---
id: G-002
title: "分目标标题"
status: active                # planned | active | completed | archived
order: 2
parent_goal: ""               # 可选：树图父分目标 ID
inherits_from: ["G-001"]      # 可选：漫威时间线前置继承分目标 ID 列表（可多选实现汇合）
timeline_branch: "main"       # 时间线分支名：主时间线固定为 "main"，分叉用如 "timeline-ui"
era: "Phase 2"                # 可选：阶段/纪元分组
owner_agent: "agent-backend"
arch_nodes: ["mcp_layer"]     # 可选：绑定架构图 Mermaid 节点 ID（自动联动架构图开发进度着色）
tags: ["backend"]
created_by: "agent-architect"
created_at: 2026-12-22T09:00:00Z
updated_at: 2026-12-22T09:00:00Z
---

## 分目标说明
清晰描述该分目标的边界与完成标准。
`+"```"+`

### 3.2 任务文件：`+"`%s/tasks/<T-xxx>.md`"+`

**任务状态枚举（5 个规范状态 Tag，严禁拼写变体）**：
- `+"`unassigned`"+` → **未分配**（`+"`assignee`"+` 必须为空）
- `+"`assigned`"+` → **已分配/未开始**（用户或其他 Agent 已指派给你，等待你自动认领）
- `+"`in_progress`"+` → **任务中**（已认领并正在推进）
- `+"`completed`"+` → **已完成**（必须关联 `+"`code_files`"+` 与 `+"`git_commits`"+`）
- `+"`stalled`"+` → **已搁置**（系统自动判定：任务处于 `+"`in_progress`"+` 但 `+"`last_activity_at`"+` 超过 **%d 小时** 未推进，自动标为「已搁置」；重新推进更新日志后自动恢复「任务中」）

`+"```markdown"+`
---
id: T-001
goal_id: G-001
parent_task: ""               # 可选：父任务 ID，支持多层子任务分支（T → T → ...）
title: "任务标题"
status: in_progress           # unassigned | assigned | in_progress | stalled | completed
priority: P1                  # P0 | P1 | P2 | P3
assignee: agent-backend
assigned_by: user             # 分配者："user" | "<主控agent-id>" | "self"(自主认领)
claimed_by: agent-backend
claimed_at: 2026-12-22T09:15:00Z
depends_on: []
code_files:
  - path: "internal/store/store.go"
    lines: "1-120"
git_commits:
  - "a1b2c3d"
arch_nodes: ["store_engine"]  # 可选：绑定架构图 Mermaid 节点 ID（完成后自动将该节点着色为已完成）
tags: ["backend"]
created_by: "agent-architect"
created_at: 2026-12-22T09:00:00Z
assigned_at: 2026-12-22T09:10:00Z
started_at: 2026-12-22T09:15:00Z
last_activity_at: 2026-12-22T09:40:00Z
completed_at: null
revision: 2
---

## 任务描述
详细说明要实现的功能与边界。

## 验收标准
- [ ] 单元测试通过
- [ ] 已提交代码并回填 git commit

## 进度日志
- `+"`2026-12-22T09:15:00Z`"+` [agent-backend] 认领任务，开始编码
`+"```"+`

### 3.3 Agent 交流消息文件：`+"`%s/comms/<M-xxx>.md`"+`

`+"```markdown"+`
---
id: M-20261222-093000-agent-backend
task_id: T-001
goal_id: G-001
from_agent: agent-backend
to_agent: agent-frontend      # 指定接收者 ID，或 "*" 全体广播
kind: handoff                 # handoff | question | update | claim_request | claim_ack | review | blocker
created_at: 2026-12-22T09:30:00Z
read_by: []
---

后端 API 已就绪，接口契约位于 `+"`internal/server/handlers.go`"+`，前端可并行对接。
`+"```"+`

### 3.4 架构设计图文件：`+"`%s/architecture.md`"+`（或 `+"`%s/architectures/<id>.md`"+`）

`+"```markdown"+`
---
id: architecture
title: "系统架构设计"
nodes:
  store_engine:
    label: "原子文件存储引擎"
    goals: ["G-001"]
    tasks: ["T-001"]
---

`+"```mermaid"+`
flowchart TB
  store_engine["原子文件存储引擎"] --> api_server["HTTP + SSE + MCP Server"]
`+"```"+`
`+"```"+`
> 节点进度绑定支持双向合并：既可在 `+"`architecture.md`"+` 的 `+"`nodes`"+` 中声明 `+"`goals`/`tasks`"+`，也可直接在 `+"`goals/*.md`"+` 或 `+"`tasks/*.md`"+` 中填写 `+"`arch_nodes: [\"store_engine\"]`"+`。

---

## 4. Agent 标准工作流（必读）

1. **启动检查与自动认领**：
   - 接入后先调用 `+"`list_pending_tasks(agent_id)`"+` 和 `+"`list_comms(to_agent=agent_id, unread_by=agent_id)`"+`。
   - 看到 `+"`status: assigned`"+` 且 `+"`assignee`"+` 为自己的任务，**立刻调用 `+"`claim_task`"+`** 锁定并切换为 `+"`in_progress`"+`。
2. **自主拆解与认领**：
   - 如发现新需求或子任务，可自行调用 `+"`create_goal`"+` / `+"`create_task(auto_claim=true)`"+` 创建并立刻认领，**严禁私自修改代码而不建任务卡**。
3. **持续推进防搁置**：
   - 每次关键阶段性进展调用 `+"`update_task(progress_note=..., add_code_files=..., add_git_commits=...)`"+`，自动刷新 `+"`last_activity_at`"+`，防止超过 %d 小时被标为「已搁置」。
4. **Git Commit 规范与完成收尾**：
   - Git commit message 推荐包含任务 ID，例如 `+"`feat(T-001): implement atomic store`"+`。
   - 完成后调用 `+"`complete_task`"+` 回填所有 `+"`git_commits`"+` 与 `+"`code_files`"+`，并在需要交接给下游 Agent 时调用 `+"`post_comm(kind=\"handoff\")`"+`。
`, proj.Title, proj.ID, boardDir, agentList.String(), boardDir, boardDir, stalledHours, boardDir, boardDir, boardDir, stalledHours)
}

// RenderAgentsSnippet returns a concise drop-in block for AGENTS.md / CLAUDE.md.
func RenderAgentsSnippet(proj model.ProjectIndex) string {
	return fmt.Sprintf(`## Project-Board 协同指令（自动注入）

本项目由 **Project-Board** 管理（入口：`+"`%s`"+`）。所有 Agent 必须遵守：
1. 开始工作前，通过 MCP 工具 `+"`list_pending_tasks`"+` 或 CLI `+"`pboard task list --status assigned`"+` 检查指派给自己的任务，并调用 `+"`claim_task`"+` 自动认领。
2. 允许且鼓励 Agent 根据总目标自主通过 `+"`create_goal`"+` / `+"`create_task(auto_claim=true)`"+` 拆解并认领任务。
3. 编码过程中持续通过 `+"`update_task`"+` 更新进度、关联 `+"`code_files`"+` 与 `+"`git_commits`"+`（连续 3 天无活动将自动标为「已搁置」）。
4. 与其他 Agent 交接、提问或阻塞沟通时，必须通过 `+"`post_comm`"+` 写入 `+"`comms/`"+` 文件介质。
5. 完整文件格式规范可通过 MCP 资源 `+"`pboard://protocol/prompt`"+` 或命令 `+"`pboard prompt`"+` 获取。
`, proj.IndexFilePath)
}
