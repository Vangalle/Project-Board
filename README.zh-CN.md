<div align="center">

# Project-Board (`pboard`)

**面向多 AI Agent 协同的高性能、纯文件驱动项目管理系统**

单二进制 Go 后端 · 严格 Markdown/YAML 文件协议 · 官方 MCP Server · `codex` / `pi` 控制面板（原生 & WSL 同等支持）· 工业极客风中英双语实时 Web 看板

[![Go](https://img.shields.io/badge/Go-1.24+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![MCP](https://img.shields.io/badge/MCP-Official%20Go%20SDK-10b981)](https://modelcontextprotocol.io/)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Linux%20%7C%20Windows%20%2B%20WSL-18181b)](#跨平台与-windows--wsl-支持)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0%20%28NO%20CLAUDE%29-red.svg)](./LICENSE)

[English](./README.md) | **简体中文**

</div>

---

## 实机演示视频

[![点击观看完整 1080p 高清配乐演示视频（48 秒）](./docs/demo-preview.gif)](https://github.com/Vangalle/Project-Board/releases/download/v0.1.0/project-board-promo-x.mp4)

> **点击上方动图**即可观看/下载完整 **1080p 高清配乐演示视频**（[`project-board-promo-x.mp4`](https://github.com/Vangalle/Project-Board/releases/download/v0.1.0/project-board-promo-x.mp4)）：演示终端 `pboard task claim` 实机认领 → 看板 SSE 实时流转、Git Commit 溯源抽屉、纯白/暗黑主题秒切、超过 72 小时自动搁置泳道、时间线悬停血缘高亮、Worktree 初始化、481 个模型实时扫描筛选与 Native/WSL 同等切换。

---

## 为什么做 Project-Board？

当多个编程 Agent（如终端里的主控 Agent、`codex`、`pi`）并行推进同一个代码仓库时，传统面向人类的 SaaS 看板既笨重又难以让 Agent 读写，而纯聊天记录很快就会丢失全局目标、任务进度和分支状态。

**Project-Board** 用最极简、极速的方式解决这个问题：

- **文件即唯一真相源（Single Source of Truth）**：总目标、分目标、任务卡、Agent 间交接消息全部以标准 `Markdown + YAML Frontmatter` 文件存储在仓库内，对人类透明、对 LLM 友好、天然融入 Git 历史。
- **零数据库、亚毫秒渲染**：单二进制 Go 后端通过 `fsnotify` 防抖监听磁盘文件变化并维护内存快照，通过 **SSE（Server-Sent Events）** 实时推送到网页端；哪怕终端里的 Agent 直接编辑 `.md` 文件，看板也会在毫秒内刷新。
- **硬程序 + 严格 Prompt 双轮驱动**：既提供官方 **MCP Server（stdio & Streamable HTTP）**、**CLI** 与 **REST API**，也内置标准化 **Agent 协议 Prompt** 和格式校验器（`pboard validate`）。

---

## 系统架构

```mermaid
flowchart LR
    subgraph FS["文件介质 (Single Source of Truth)"]
        IDX["project-board.index.md<br/>总目标 · Scope · Agent 配置"]
        GOALS[".pboard/goals/*.md<br/>多级分目标 · 时间线继承 · arch_nodes"]
        TASKS[".pboard/tasks/*.md<br/>多级子任务 · 状态 · Commit · arch_nodes"]
        ARCH[".pboard/architecture.md<br/>Mermaid 架构图 · 双向进度绑定"]
        COMMS[".pboard/comms/*.md<br/>Agent 协作留言与交接记录"]
    end

    subgraph ENGINE["pboard 单二进制 Go 后端"]
        STORE["原子文件存储 + 内存快照<br/>fsnotify 热重载 + 72h 自动搁置检测"]
        GIT["Git Commit 缓存解析<br/>轻量 Worktree 管理 & 冲突预检"]
        RUNNER["Agent Runner (codex / pi)<br/>Native & WSL 同等调度 + 模型扫描"]
        SSE["REST API + SSE 实时广播"]
        MCP["官方 MCP Server<br/>(stdio & /mcp HTTP)"]
    end

    subgraph CLIENTS["Web 控制台 & 终端 Agent"]
        WEB["工业极客风 Web UI（EN / 中）<br/>看板 · 泳道 · 时间线 · 树图 · 协作消息 · Agent 控制台"]
        AGENTS["终端 / 外部编程 Agent<br/>(Codex · Pi · Antigravity 等)"]
    end

    FS <--> STORE
    STORE <--> GIT
    STORE <--> RUNNER
    STORE --> SSE
    STORE <--> MCP
    SSE <--> WEB
    RUNNER -->|实时 JSONL 流| SSE
    MCP <--> AGENTS
    FS <-. 直接读写 .-> AGENTS
```

---

## 核心功能一览

### 1. 六大视图 · 工业极客风 Web UI（4 套可切换配色 + 中英双语切换）
内置 **4 套精心打磨的工业极客风配色**（顶部一键切换或按 `[` / `]` 秒切）与 **中英双语界面（顶部 `EN / 中` 一键切换，支持 `?lang=en|zh`）**：
- `BRAUN·橙黑`（默认碳黑 + Braun 安全橙 + 冰青 + LED 翠绿）
- `TVA·流金暗黑`（黑曜石 + 流金琥珀光轨）
- `TITANIUM·钛灰`（冷钛灰单色 + 电光青柠）
- `PURE·纯白`（`#ffffff` 纯净白底 + 中性冷灰精密线框）

支持全键盘快捷键（`1`–`6` 切视图、`a` 架构设计浮窗、`n` 新建任务、`g` 新建分目标、`p` 协议与校验、`r` 强制重载、`Esc` 关闭弹窗）：

| 视图 | 快捷键 | 核心能力 |
|---|---|---|
| **01 看板** | `1` | 5 列规范状态拖拽流转、按分目标子树/Agent/关键词筛选、多级子任务徽标、卡片内联指派 Agent、代码文件与 Git Commit 徽标 |
| **02 泳道** | `2` | 支持按 **分目标 / Agent / 优先级** 切换；**「按 Agent 泳道」拖入卡片即自动分配并触发认领** |
| **03 时间线** | `3` | 黄金分割比（$\varphi = 1.618$）同侧亲和 + 区间复用参差布局、平直主轴、各向异性高预张力钢琴弦物理拖拽（60fps 零模糊）、悬停血缘高亮、「错落节奏」微调、拖拽平移与缩放 |
| **04 目标树图** | `4` | 任意深度 `项目总目标 → G → G → ... → T → T → ...` 逐层完成度汇总，支持 **SVG 树形图** 与 **可折叠大纲树** 一键切换 |
| **05 协作消息** | `5` | `.pboard/comms/*.md` Agent 文件留言板（任务交接、分配与认领回执、阻塞告警、代码评审、合并报告） |
| **06 Agent 控制台** | `6` | `codex` / `pi` 实例池、自动扫描本机与 WSL 支持模型、轻量 Worktree 隔离、Merge Agent 合并、SSE 实时日志流 |
| **架构设计浮窗** | `a` | 右侧 **Mermaid v13** 架构图浮窗（基于 `.pboard/architecture.md`），按关联任务实时进度自动着色；点击架构节点筛选对应任务、点空白处还原，底部区域支持一键折叠 |

### 2. 无限层级目标/任务拆解 + Mermaid 架构图双向进度联动
- **多层分支树（`Project → G → G → ... → T → T → ...`）**：分目标（`parent_goal`）与任务（`parent_task`）均支持任意层级嵌套，内置严格无环校验（`pboard validate`）与递归进度汇总，贯穿树图、看板、泳道、时间线、CLI、REST 与 MCP。
- **文档驱动的架构设计图与实时着色**：在 `.pboard/architecture.md`（或 `.pboard/architectures/*.md`）中编写 Mermaid 架构图，并通过 YAML Frontmatter 的 `nodes` / `arch_nodes` 与目标/任务双向绑定。按 `a` 打开右侧浮窗即可查看按最新开发进度自动着色的架构图，点击任意节点精准联动筛选关联任务；全站移除外链字体阻塞，离线秒开。

### 3. 五种规范任务进度 Tag + 3 天自动「已搁置」
- **`unassigned`（未分配）** · **`assigned`（已分配/未开始）** · **`in_progress`（任务中）** · **`stalled`（已搁置）** · **`completed`（已完成）**。
- **自动搁置引擎**：任务处于 `in_progress` 且超过 `stalled_after_hours`（默认 **72 小时 / 3 天**）无活动记录时，系统自动判定为 `已搁置` 并高亮显示搁置时长；一旦有新进度或 Commit 更新，自动恢复为 `任务中`。
- **完整分配与认领溯源**：记录 `assignee`（执行者）、`assigned_by`（分配者）与 `claimed_by`（认领锁定者）。即便你在终端里直接让某个 Agent 自主认领任务（通过 MCP、CLI 或直接编辑 `.md` 文件），看板也会毫秒级刷新并清晰标注 **`@<agent-id>` + `自主认领`** 或 **`by @<分配者>`**。

### 4. `codex` & `pi` 控制面板 + 自动模型扫描
- **原生支持 `codex` 与 `pi`**：自动探测本机二进制路径与版本，支持按 Agent 独立配置 `sandbox`（codex）或 `--tools` / `--thinking`（pi）、附加角色 Prompt、暂停接单开关与单 Agent 并发锁。
- **自动扫描可用模型（无需手敲）**：
  - `pi`：自动调用 `pi --list-models` 扫描所有已配置 Provider 的可用模型（含上下文长度与 Thinking 标记）。
  - `codex`：自动读取 `~/.codex/config.toml`（仅读取 `model` 字段）与 `~/.codex/models_cache.json` 列出可用模型并标注默认模型。
  - 扫描过程**绝不读取或暴露任何 API Key / 凭证**。
- **实时流式终端**：通过 SSE 实时推送 `codex exec --json` / `pi --mode json --no-session` 输出，支持 **`STRUCTURED` 结构化事件流** 与 **`RAW` 原始日志** 一键切换，支持随时强停并释放任务认领。

### 5. 轻量 Worktree 隔离 + Merge Agent 合并协调
- **零冗余工作区隔离**：配置为 `isolation: worktree` 的 Agent 会在 `<repo>/.pboard-worktrees/<agent-id>`（分支 `pboard/<agent-id>`）运行——与主仓共享 `.git` 对象库，不重复占用历史空间，并自动写入 `.git/info/exclude` 保持 `git status` 干净。
- **零接触冲突预检**：通过 `git merge-tree --write-tree` 实时预判每个隔离分支是 `CLEAN` 还是 `CONFLICT`。
- **Merge Agent 合并 + 自动清理**：可一键唤起指定的 **Merge Agent**（如 `codex-merger`）将隔离分支合并到主分支、按语义解决冲突并跑测试验证，合并成功后自动清理临时 Worktree 与分支（无冲突时也支持一键零 LLM 快速 Git 合并）。

### 6. 跨平台与 Windows + WSL 支持
- 单二进制原生支持 **macOS / Linux / Windows**（`make build-windows` 直接产出 `bin/pboard.exe`）。
- **Windows 原生与 WSL 同等地位**：每个 Agent 可独立选择 `runtime: native`（Windows 本机）或 `runtime: wsl`（指定 WSL 发行版如 `Ubuntu`），后端自动探测两端 `codex` / `pi` 与可用模型，并自动完成 `D:\Proj` / `\\wsl.localhost\Ubuntu\...` ↔ `/mnt/d/Proj` / `/home/...` 路径转换。

---

## 快速开始（零基础全平台安装指南）

> 即使你之前从未装过 Go 或 Node.js，按下面步骤 3 分钟即可跑起来。

### 步骤 0：安装前置环境（Go 1.24+ & Node.js 20+ & pnpm）

#### 1) 安装 Go（1.24 或更高版本）

- **macOS**：
  - 方式一（Homebrew，推荐）：
    ```bash
    brew install go
    ```
  - 方式二（无 Homebrew）：前往 [go.dev/dl](https://go.dev/dl/)（国内镜像：[golang.google.cn/dl](https://golang.google.cn/dl/)）下载对应芯片的 `.pkg` 安装包（Apple Silicon 选 `arm64`，Intel 选 `amd64`），双击一路下一步即可。

- **Windows（PowerShell / CMD）**：
  - 方式一（Win10/Win11 自带 `winget`，推荐）：
    ```powershell
    winget install --id GoLang.Go -e
    ```
  - 方式二（图形安装包）：前往 [go.dev/dl](https://go.dev/dl/)（国内镜像：[golang.google.cn/dl](https://golang.google.cn/dl/)）下载 `go1.xx.x.windows-amd64.msi`，双击安装。
  - **注意**：安装完成后请**关闭并重新打开终端（PowerShell）**，使 `PATH` 生效。

- **Linux（Ubuntu / Debian / WSL）**：
  > 注意：很多 Ubuntu/Debian 默认源里的 `apt install golang` 版本过旧（< 1.24），**请使用官方二进制包**：
  ```bash
  # 以 amd64 为例（ARM 服务器请将 amd64 替换为 arm64）
  curl -LO https://go.dev/dl/go1.24.4.linux-amd64.tar.gz
  sudo rm -rf /usr/local/go
  sudo tar -C /usr/local -xzf go1.24.4.linux-amd64.tar.gz

  # 写入 PATH（bash 用户改 ~/.bashrc，zsh 用户改 ~/.zshrc）
  echo 'export PATH="/usr/local/go/bin:$PATH"' >> ~/.bashrc
  source ~/.bashrc
  ```

- **验证 Go 是否安装成功 &（中国大陆用户推荐）配置国内代理加速**：
  ```bash
  go version
  # 应输出类似：go version go1.24.x ...

  # 如果你在国内网络环境，强烈建议配置 GOPROXY，否则拉取依赖可能超时：
  go env -w GOPROXY=https://goproxy.cn,direct
  ```

#### 2) 安装 Node.js（20+）与 pnpm（用于编译前端界面）

- **macOS**：
  ```bash
  brew install node
  npm install -g pnpm
  ```
- **Windows（PowerShell）**：
  ```powershell
  winget install --id OpenJS.NodeJS.LTS -e
  # 重开 PowerShell 后执行：
  npm install -g pnpm
  ```
  > 也可直接从 [nodejs.org](https://nodejs.org/) 下载 LTS 安装包安装。
- **Linux / WSL（Ubuntu / Debian）**：
  ```bash
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
  sudo npm install -g pnpm
  ```
- **验证安装**：
  ```bash
  node -v   # 应 >= v20.x
  pnpm -v   # 应输出版本号
  ```
  > （国内网络如果 `pnpm install` 慢，可执行：`pnpm config set registry https://registry.npmmirror.com`）

- **可选依赖**：如需使用「06 Agent 控制台」直接调度本地或 WSL 编程 Agent，按需安装 `codex` 和/或 `pi` 即可（不装也不影响看板、泳道、时间线、目标树图、协作消息与 MCP 服务）。

---

### 步骤 1：克隆仓库并构建

```bash
git clone https://github.com/Vangalle/Project-Board.git
cd Project-Board
```

**macOS / Linux / WSL**：
```bash
# 编译后端单二进制（产出 bin/pboard）
make build
# 等价于：go build -trimpath -ldflags="-s -w" -o bin/pboard ./cmd/pboard

# 构建 Web UI 静态资源（产出 web/dist）
make build-web
# 等价于：cd web && pnpm install && pnpm build && cd ..
```

**Windows（PowerShell，无需安装 `make`）**：
```powershell
# 编译后端单二进制（产出 bin\pboard.exe）
go build -trimpath -ldflags="-s -w" -o bin\pboard.exe .\cmd\pboard

# 构建 Web UI 静态资源（产出 web\dist）
cd web
pnpm install
pnpm build
cd ..
```

> 也可在 macOS / Linux 上直接交叉编译 Windows 版本：`make build-windows`（产出 `bin/pboard.exe`）。

---

### 步骤 2：一键运行示范项目

仓库自带完整的示范项目 [`examples/demo-project`](./examples/demo-project)（包含分支/汇合时间线、5 种状态含超过 3 天自动搁置示例、协作消息以及 `codex` / `pi` / `merger` Agent 模板）：

**macOS / Linux / WSL**：
```bash
./bin/pboard serve \
  --index ./examples/demo-project/project-board.index.md \
  --ui-dir ./web/dist \
  --addr :8080
```

**Windows（PowerShell）**：
```powershell
.\bin\pboard.exe serve `
  --index .\examples\demo-project\project-board.index.md `
  --ui-dir .\web\dist `
  --addr :8080
```

打开浏览器访问：**http://127.0.0.1:8080**（可在顶部随时切换 **4 套主题** 与 **`EN / 中` 双语界面**）。

---

### 步骤 3：在你自己的项目中初始化

**macOS / Linux / WSL**：
```bash
# 1. 在目标项目根目录生成 project-board.index.md 与 .pboard/ 目录
./bin/pboard init --dir /path/to/your-project --title "我的项目"

# 2. 启动看板与 MCP HTTP 服务
./bin/pboard serve \
  --index /path/to/your-project/project-board.index.md \
  --ui-dir /path/to/Project-Board/web/dist \
  --addr :8080
```

**Windows（PowerShell）**：
```powershell
# 1. 初始化你的项目
.\bin\pboard.exe init --dir D:\Projects\my-app --title "My App"

# 2. 启动看板与 MCP HTTP 服务
.\bin\pboard.exe serve `
  --index D:\Projects\my-app\project-board.index.md `
  --ui-dir .\web\dist `
  --addr :8080
```

> 默认情况下，`project-board.index.md` 所在的目录即为项目范围（`scope: "."`），也可在 frontmatter 中自定义 `scope` 指向任意代码根目录。

### 常见问题排查（FAQ）

| 问题 | 解决方法 |
|---|---|
| 执行 `go version` 提示 `command not found` / 不是内部或外部命令 | 安装完 Go 后**关闭并重新打开终端**；Linux/WSL 检查 `/usr/local/go/bin` 是否已加入 `~/.bashrc` 或 `~/.zshrc`。 |
| `go build` 卡住或报 `proxy.golang.org` 连接超时 | 执行 `go env -w GOPROXY=https://goproxy.cn,direct` 后重试。 |
| Windows 下运行 `make build` 报错 | Windows 默认没有 `make`，请直接使用上方「Windows（PowerShell）」中的 `go build` 与 `pnpm build` 命令。 |
| 端口 `:8080` 已被占用 | 将 `--addr :8080` 改为其他端口（例如 `--addr :9090`），然后访问 `http://127.0.0.1:9090`。 |
| 升级代码后界面没有变化 | 重新运行一次 `cd web && pnpm build` 刷新 `web/dist`，浏览器强刷即可。 |

---

## 让你的终端 Agent 接入 Project-Board

### 方式 A：官方 MCP Server（推荐）

**1. Stdio 模式**（配置到任意支持 MCP 的客户端，如 Codex / Cursor / Antigravity）：
```json
{
  "mcpServers": {
    "project-board": {
      "command": "/path/to/Project-Board/bin/pboard",
      "args": ["mcp", "--index", "/path/to/your-project/project-board.index.md"]
    }
  }
}
```

**2. Streamable HTTP 模式**（运行 `pboard serve` 时自动暴露）：
```text
http://127.0.0.1:8080/mcp
```

暴露的 18 个核心 MCP 工具包括：`get_board`、`get_timeline`、`get_tree`、`list_pending_tasks`、`create_goal`、`update_goal`、`create_task`（支持 `parent_task` 与 `auto_claim: true`）、`claim_task`、`assign_task`、`update_task`、`complete_task`、`release_task`、`post_comm`、`list_comms`、`mark_comm_read`、`validate_board`、`get_architectures`、`save_architecture`，以及协议资源 `pboard://protocol/prompt`。

### 方式 B：CLI + Prompt 注入

```bash
# 导出完整文件格式与协作 Prompt（可喂给任意终端 Agent）
./bin/pboard prompt --index /path/to/project-board.index.md

# 导出精简片段直接粘贴进项目的 AGENTS.md
./bin/pboard prompt --snippet --index /path/to/project-board.index.md

# 常用 CLI 命令
./bin/pboard board                                     # 终端查看看板总览
./bin/pboard task create --goal G-001 --title "..." --agent codex-backend --auto-claim
./bin/pboard task claim T-004 --agent pi-frontend      # 原子认领任务
./bin/pboard task complete T-004 --agent pi-frontend --commits abc1234 --summary "已完成"
./bin/pboard comm post --from codex-backend --to pi-frontend --kind handoff --body "API 已就绪"
./bin/pboard validate                                  # 严格校验所有文件格式与 DAG 无环
./bin/pboard watch --agent codex-backend --auto-claim  # 轻量 SSE 自动认领守护进程
```

---

## 文件协议规范

项目看板完全由以下纯文本 Markdown 文件驱动（详细规范见 [`prompts/AGENT_PROTOCOL.md`](./prompts/AGENT_PROTOCOL.md)）：

```text
<project-root>/
├── project-board.index.md          # 项目入口：总目标、scope 范围、stalled 阈值、注册 Agent
└── .pboard/
    ├── architecture.md             # Mermaid 架构设计图 + nodes ↔ 分目标/任务双向进度绑定
    ├── goals/G-001.md              # 多级分目标（parent_goal 树层级 + inherits_from 时间线继承 + arch_nodes）
    ├── tasks/T-001.md              # 多级任务卡（parent_task、5 状态 Tag、assignee/claim、commits、arch_nodes）
    └── comms/M-*.md                # Agent 协作消息介质（交接、认领通知、阻塞、评审、合并报告）
```

---

## HTTP REST & SSE API 概览

| 路径 | 方法 | 说明 |
|---|---|---|
| `/api/v1/snapshot` | `GET` | 内存快照（总目标、分目标、任务、消息、汇总与校验结果） |
| `/api/v1/board` | `GET` | 看板 5 列分组数据（支持 `goal_id` / `agent_id` / `q` 过滤） |
| `/api/v1/swimlanes` | `GET` | 泳道视图（`?group_by=goal\|agent\|priority`） |
| `/api/v1/graph/timeline` | `GET` | 分支与汇合时间线 DAG 数据 |
| `/api/v1/graph/tree` | `GET` | 项目总目标 → 分目标 → 任务树图数据 |
| `/api/v1/goals`, `/api/v1/tasks` | `GET`/`POST`/`PATCH`/`DELETE` | 分目标与任务 CRUD |
| `/api/v1/tasks/{id}/assign` | `POST` | 分配任务 → 写 `comms/` + SSE 广播 + 触发自动认领 |
| `/api/v1/tasks/{id}/claim` | `POST` | 原子认领任务（并发安全） |
| `/api/v1/tasks/{id}/complete` | `POST` | 完成任务并关联 `git_commits` & `code_files` |
| `/api/v1/comms` | `GET`/`POST` | 读写 `.pboard/comms/` 协作消息文件 |
| `/api/v1/architectures` | `GET`/`POST`/`PUT`/`DELETE` | 读写/删除 `.pboard/architecture.md` Mermaid 架构图与节点进度绑定 |
| `/api/v1/agents/control` | `GET` | Agent 控制面板全量状态（引擎探针、WSL 发行版、运行态、Worktrees） |
| `/api/v1/agents/models` | `GET` | 实时扫描 `codex` / `pi`（Native 或 WSL）已支持的模型列表 |
| `/api/v1/agents/{id}/run` / `stop` / `preview` | `POST` | 启动 / 强停 / 预览 `codex` 或 `pi` 执行 |
| `/api/v1/worktrees/{agentId}/merge` / `clean` | `POST` | 唤起 Merge Agent 合并、快速 Git 合并或清理 Worktree |
| `/api/v1/events` | `GET` | 实时 SSE 事件流（文件变更、认领事件、Agent 实时 JSONL 日志） |
| `/api/v1/validate`, `/api/v1/prompt` | `GET` | Schema/DAG 校验与 Agent 规范 Prompt |
| `/mcp` | `GET`/`POST` | 官方 Streamable HTTP MCP 端点 |

---

## 开发与测试

```bash
# 运行全部 Go 单元测试（含竞态检测、并发抢领、72h 自动搁置、真实 Git Worktree 合并/冲突、WSL 路径与 MCP 端到端）
make test

# 前端热更新开发（Vite 自动代理 /api 与 /mcp 到 :8080）
cd web && pnpm dev
```

---

## License

[MIT + NO CLAUDE License (`MITNC-1.0`)](./LICENSE) (`LicenseRef-MITNC-1.0`) © 2026 Vangalle

> Permissive MIT-style terms for everyone — **except Anthropic, PBC** (including its affiliates, personnel acting on its behalf, crawlers, training/evaluation pipelines, products, and internal research models). See [`LICENSE`](./LICENSE) for full terms.
