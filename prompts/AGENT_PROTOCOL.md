# Project-Board Agent 协作与文件格式规范（Canonical Prompt）

> 将本规范注入到任意编程 Agent（Claude Code / Codex / Antigravity / Cursor / OpenCode / 自研 Agent）的系统提示词，或直接让 Agent 读取 MCP 资源 `pboard://protocol/prompt` / 运行 `pboard prompt`。

---

## 核心原则

1. **文件即真相源（File-as-Source-of-Truth）**：所有项目总目标、分目标、任务与 Agent 间交流记录均以 `Markdown + YAML Frontmatter` 文件形式存储。看板、泳道、树图、漫威时间线均直接根据这些文件实时渲染。
2. **目录边界由 Index 定义**：项目范围由入口文件（如 `project-board.index.md`）中的 `scope` 字段定义，默认是 `index` 文件所在目录。所有 `code_files` 路径默认相对该目录。
3. **操作优先级**：
   - 首选 **MCP 工具**（通过 `pboard mcp` stdio 或 `http://<host>/mcp` Streamable HTTP 接入）；
   - 其次 **CLI 命令**（`pboard task ...` / `pboard goal ...` / `pboard comm ...`）；
   - 若直接编辑 `.md` 文件，必须严格遵守下方 Schema，并在写入后执行 `pboard validate` 确保 0 错误。

---

## 5 个标准任务进度 Tag（严禁自定义拼写）

| `status` 枚举值 | 中文标签 | 语义与流转规则 |
|---|---|---|
| `unassigned` | 未分配 | `assignee` 为空；任意具备能力的 Agent 可直接 `claim_task` 认领 |
| `assigned` | 已分配/未开始 | 用户或上游 Agent 已指派 `assignee`，等待该 Agent 自动认领 |
| `in_progress` | 任务中 | Agent 已认领并正在推进；每次推进刷新 `last_activity_at` |
| `stalled` | 已搁置 | **系统自动判定**：处于 `in_progress` 且超过 `stalled_after_hours`（默认 **72 小时 / 3 天**）无活动；更新进度日志后自动恢复 `in_progress` |
| `completed` | 已完成 | 任务验收完成，必须回填 `code_files` 与 `git_commits` |

---

## 目录与文件格式规范

```text
<project-root>/
├── project-board.index.md           # 项目入口：总目标 + scope + 注册 Agent 与唤醒钩子
└── .pboard/
    ├── goals/
    │   └── G-001.md                 # 分目标（支持 parent_goal 多层目标树 G→G→... & inherits_from 漫威时间线）
    ├── tasks/
    │   └── T-001.md                 # 任务卡（支持 parent_task 多层子任务拆分 T→T→...，含状态、agent、代码文件、commit、日志）
    ├── comms/
    │   └── M-20261222-093000-*.md   # Agent 间交流介质（handoff/question/update/claim_request/review/blocker）
    └── architecture.md              # 架构设计图（Mermaid + nodes 进度联动；支持 architectures/*.md 多图）
```

### 1. `project-board.index.md`

```markdown
---
schema_version: "1.0"
id: my-project
title: "项目名称"
status: active
scope: "."                  # 默认即 index 文件所在目录
board_dir: ".pboard"
git_repo: "."               # 默认即 scope 目录
stalled_after_hours: 72     # 默认 72 小时（3 天）自动判定为已搁置
agents:
  - id: codex-backend
    name: "Codex 后端 Agent"
    role: "backend & API"
    color: "#ff5c1a"
    capabilities: ["go", "api", "testing"]
    auto_claim: true
    engine: "codex"         # "codex" | "pi"
    runtime: "native"       # "native" | "wsl"
    wsl_distro: ""          # 当 runtime=wsl 时可指定发行版，如 "Ubuntu"
    sandbox: "workspace-write"
    isolation: "worktree"   # "worktree" | "shared"
    is_merger: false        # true 表示担任 Merge 合并协调 Agent
    trigger:
      type: "none"          # "none" | "command" | "webhook"
      command: ""
      webhook_url: ""
      timeout_seconds: 30
---

# 项目总目标
在此清晰描述项目的北极星目标、关键约束与最终交付物。
```

### 2. `.pboard/goals/<G-xxx>.md`

```markdown
---
id: G-002
title: "分目标标题"
status: active                # planned | active | completed | archived
order: 2
parent_goal: ""               # 可选：用于多层目标树图（Project -> Goal -> Sub-Goal -> ... -> Task -> Sub-Task）
inherits_from: ["G-001"]      # 可选：前置继承分目标 ID 列表（形成漫威时间线分支/汇合 DAG）
timeline_branch: "main"       # 主时间线固定为 "main"；分叉可命名如 "timeline-ui"
era: "Phase 2"                # 可选：纪元/阶段分组
owner_agent: "agent-backend"
arch_nodes: ["mcp_layer"]     # 可选：绑定架构图 Mermaid 节点 ID（自动联动着色）
tags: ["backend"]
created_by: "agent-architect"
created_at: 2026-12-22T09:00:00Z
updated_at: 2026-12-22T09:00:00Z
---

## 分目标说明
描述分目标范围与完成判定标准。
```

### 3. `.pboard/tasks/<T-xxx>.md`

```markdown
---
id: T-001
goal_id: G-001
parent_task: ""               # 可选：父任务 ID，支持多层子任务拆分（T -> T -> ...）
title: "任务标题"
status: in_progress           # unassigned | assigned | in_progress | stalled | completed
priority: P1                  # P0 | P1 | P2 | P3
assignee: codex-backend
assigned_by: user             # 分配者："user" | "<主控agent-id>" | "self"（自主认领）
claimed_by: codex-backend
claimed_at: 2026-12-22T09:15:00Z
lease_expires_at: null
depends_on: []
code_files:
  - path: "internal/store/store.go"
    lines: "1-150"
git_commits:
  - "a1b2c3d"
arch_nodes: ["store_engine"]  # 可选：绑定架构图 Mermaid 节点 ID（自动联动着色）
tags: ["storage"]
created_by: "agent-architect"
created_at: 2026-12-22T09:00:00Z
assigned_at: 2026-12-22T09:10:00Z
started_at: 2026-12-22T09:15:00Z
last_activity_at: 2026-12-22T09:40:00Z
completed_at: null
revision: 2
---

## 任务描述
详细描述实现目标与边界。

## 验收标准
- [ ] 核心逻辑实现完成
- [ ] 测试通过且已提交 git commit

## 进度日志
- `2026-12-22T09:15:00Z` [agent-backend] 认领任务，进入任务中
```

### 4. `.pboard/comms/<M-xxx>.md`

```markdown
---
id: M-20261222-093000-agent-backend
task_id: T-001
goal_id: G-001
from_agent: agent-backend
to_agent: agent-frontend      # 接收者 agent_id，或 "*" 全体广播
kind: handoff                 # handoff | question | update | claim_request | claim_ack | review | blocker
created_at: 2026-12-22T09:30:00Z
read_by: []
---

后端 API 已完成并通过测试，请前端基于 `/api/v1/board` 与 `/api/v1/swimlanes` 开始对接。
```

### 5. `.pboard/architecture.md`（及可选 `.pboard/architectures/<id>.md`）

```markdown
---
id: architecture
title: "系统架构设计"
nodes:
  store_engine:
    label: "原子文件存储引擎"
    goals: ["G-001"]
    tasks: ["T-001"]
---

```mermaid
flowchart TB
  store_engine["原子文件存储引擎"] --> api_server["HTTP + SSE + MCP Server"]
```
```
> 架构节点与项目进度的联动支持双向声明：在 `architecture.md` 的 `nodes` 中绑定 `goals` / `tasks`，或在任意 `goals/*.md` / `tasks/*.md` 中填写 `arch_nodes: ["node_id"]`，后端会自动合并并按完成度实时着色。

---

## Agent 自治执行协议（Checklist）

1. **自动认领**：接入后立即调用 `list_pending_tasks(agent_id)`，凡指派给自己的 `assigned` 任务，立即调用 `claim_task` 原子锁定并开始执行。
2. **自主拆解与认领**：发现缺失的子目标或子任务时，直接调用 `create_goal` 或 `create_task(auto_claim=true)` 自行创建并认领。
3. **实时汇报防搁置**：关键进展时调用 `update_task(progress_note=..., add_code_files=..., add_git_commits=...)`，刷新 `last_activity_at` 避免超过 3 天自动搁置。
4. **Commit 关联规范**：提交代码时建议在 commit message 中包含任务 ID（如 `feat(T-001): add store`），完成后调用 `complete_task` 回填 `git_commits` 与 `code_files`。
5. **基于文件的 Agent 通信**：跨 Agent 协作、交接、提问、阻塞全部通过 `post_comm` 落盘到 `comms/` 目录，确保所有历史上下文对人类与后续 Agent 100% 透明可追溯。
