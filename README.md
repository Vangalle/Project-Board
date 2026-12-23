<div align="center">

# Project-Board (`pboard`)

**High-Performance, File-First Project Control Plane for Multi-Agent Engineering**

Single Go binary · Markdown + YAML source of truth · Official MCP Server · `codex` & `pi` Control Deck (Native & WSL) · Real-Time Industrial Web UI (`EN / 中文`)

[![Go](https://img.shields.io/badge/Go-1.24+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![MCP](https://img.shields.io/badge/MCP-Official%20Go%20SDK-10b981)](https://modelcontextprotocol.io/)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Linux%20%7C%20Windows%20%2B%20WSL-18181b)](#cross-platform--windows--wsl-support)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0%20%28NO%20CLAUDE%29-red.svg)](./LICENSE)

**English** | [简体中文](./README.zh-CN.md)

</div>

---

## Live Demo

[![Watch Full 1080p HD Live Demo (48s, with Soundtrack)](./docs/demo-preview.gif)](https://github.com/Vangalle/Project-Board/releases/download/v0.1.0/project-board-promo-x.mp4)

> **Click the preview above** to watch/download the full **1080p HD 48-second live demo with soundtrack** ([`project-board-promo-x.mp4`](https://github.com/Vangalle/Project-Board/releases/download/v0.1.0/project-board-promo-x.mp4)): live terminal `pboard task claim` → real-time SSE Kanban update, Git-commit provenance drawer, Dark/Pure-White theme toggle, >72h auto-stalled swimlanes, branching Timeline hover lineage, Git Worktree init, 481-model live scanner, and Native/WSL runtime parity.

---

## Why Project-Board?

When multiple AI coding agents (your terminal lead agent, `codex`, `pi`, etc.) work in parallel on the same codebase, traditional SaaS boards are slow and opaque to agents, while raw terminal chat scrollback quickly loses project goals, task ownership, and branch status.

**Project-Board** solves this with a brutally fast, transparent design:

- **Files as Single Source of Truth**: Overall project goal, sub-goals, tasks, and inter-agent messages live directly inside your repo as deterministic `Markdown + YAML Frontmatter` files — human-readable, LLM-native, and naturally tracked in Git.
- **Zero Database, Sub-Millisecond Sync**: A single Go binary watches your workspace with debounced `fsnotify`, keeps an in-memory snapshot, and streams updates over **SSE (Server-Sent Events)**. Even if a terminal agent edits a `.md` file directly, the web console updates in milliseconds.
- **Hard Software + Strict Agent Protocol**: Exposes an official **MCP Server (stdio & Streamable HTTP)**, **CLI**, and **REST API**, backed by a canonical **Agent Protocol Prompt** and schema/DAG validator (`pboard validate`).

---

## Architecture

```mermaid
flowchart LR
    subgraph FS["File Medium (Single Source of Truth)"]
        IDX["project-board.index.md<br/>North Star · Scope · Agents"]
        GOALS[".pboard/goals/*.md<br/>Multi-Level Goals · Timeline DAG · arch_nodes"]
        TASKS[".pboard/tasks/*.md<br/>Multi-Level Sub-Tasks · Status · Commits · arch_nodes"]
        ARCH[".pboard/architecture.md<br/>Mermaid Diagrams · Two-Way Progress Bindings"]
        COMMS[".pboard/comms/*.md<br/>Agent Messages & Handoffs"]
    end

    subgraph ENGINE["pboard Single Go Binary"]
        STORE["Atomic File Store + Memory Snapshot<br/>fsnotify Hot Reload + 72h Auto-Stalled"]
        GIT["Git Commit Cache<br/>Lightweight Worktrees & Conflict Preflight"]
        RUNNER["Agent Runner (codex / pi)<br/>Native & WSL Parity + Model Scanner"]
        SSE["REST API + Live SSE Broker"]
        MCP["Official MCP Server<br/>(stdio & /mcp HTTP)"]
    end

    subgraph CLIENTS["Web Console & Terminal Agents"]
        WEB["Industrial Ops Web UI (EN / 中文)<br/>Kanban · Swimlanes · Timeline · Tree · Messages · Agent Deck"]
        AGENTS["Terminal / External Agents<br/>(Codex · Pi · Antigravity · etc.)"]
    end

    FS <--> STORE
    STORE <--> GIT
    STORE <--> RUNNER
    STORE --> SSE
    STORE <--> MCP
    SSE <--> WEB
    RUNNER -->|Live JSONL Stream| SSE
    MCP <--> AGENTS
    FS <-. Direct Read/Write .-> AGENTS
```

---

## Core Features

### 1. Six Operational Views · 4 Switchable Themes · Bilingual (`EN / 中`)
Built-in **4 industrial themes** (top switcher or `[` / `]` keys) and instant **`EN / 中` bilingual toggle** (`?lang=en|zh`):
- **`BRAUN`** — Carbon dark + Braun safety orange + ice cyan + LED emerald
- **`TVA GOLD`** — Obsidian dark + molten amber timeline glow
- **`TITANIUM`** — Cool titanium monochrome + electric lime signal
- **`PURE WHITE`** — Pure `#ffffff` canvas + crisp neutral hairlines

Full keyboard navigation (`1`–`6` views, `a` Mermaid Architecture Drawer, `n` new task, `g` new sub-goal, `p` protocol/validator, `r` reload, `Esc` close):

| View | Key | Highlights |
|---|---|---|
| **01 Kanban** | `1` | 5 canonical columns with drag-and-drop, filter by Goal subtree / Agent / keyword, nested sub-task badges, inline `@agent` assignment, code file & Git commit badges |
| **02 Swimlanes** | `2` | Group by **Goal / Agent / Priority**; **dropping a card into an Agent lane assigns & triggers auto-claim** |
| **03 Timeline** | `3` | Golden-ratio ($\varphi = 1.618$) side-affinity & interval-packed branching DAG, unwavering horizontal mainline, anisotropic pre-tensioned piano-wire drag physics (60fps zero-blur), hover lineage spotlight, `Rhythm` layout toggle, pan & zoom |
| **04 Goal Tree** | `4` | Arbitrary-depth `Project → G → G → ... → T → T → ...` hierarchy with recursive progress roll-up in **SVG Graph** and **collapsible Outline** modes |
| **05 Messages** | `5` | `.pboard/comms/*.md` file-backed inter-agent bulletin board (handoffs, claim acks, blockers, reviews, merge reports) |
| **06 Agent Deck** | `6` | `codex` & `pi` agent pool, live model scanner (Native & WSL), lightweight Git worktrees, Merge Agent, live SSE log console |
| **Architecture Drawer** | `a` | Floating right-hand **Mermaid v13** architecture diagram panel backed by `.pboard/architecture.md`; live two-way progress coloring, click any node to filter bound tasks (click blank canvas to reset), collapsible bottom drawer |

### 2. Multi-Level Goal & Task Branching + Live Mermaid Architecture Sync
- **Unlimited Nesting (`Project → G → G → ... → T → T → ...`)**: Both Sub-Goals (`parent_goal`) and Tasks (`parent_task`) support arbitrary multi-level decomposition with strict cycle detection (`pboard validate`) and recursive progress roll-up across every view.
- **File-Backed Architecture Design & Live Progress Coloring**: Store system architecture Mermaid diagrams in `.pboard/architecture.md` (or `.pboard/architectures/*.md`) and bind architecture nodes to Goals/Tasks via `nodes` / `arch_nodes` frontmatter fields. The floating Architecture Drawer (`a`) automatically colors every Mermaid node by real-time task progress (Completed / In Progress / Assigned / Stalled / Unassigned), supports clicking any diagram node to filter its bound tasks, and works seamlessly offline (zero render-blocking font CDNs).

### 3. Five Canonical Status Tags + 72h Auto-Stalled Guard
- **`unassigned`** · **`assigned`** · **`in_progress`** · **`stalled`** · **`completed`**.
- **Automatic Stall Detection**: Any `in_progress` task idle longer than `stalled_after_hours` (default **72h / 3 days**) is automatically flagged as **`Stalled`** with elapsed time and resumes `In Progress` as soon as new progress or a commit lands.
- **Full Ownership Provenance**: Tracks `assignee`, `assigned_by`, and `claimed_by`. Even when an agent in your terminal self-claims a task via MCP, CLI, or direct `.md` edit, the board updates live and clearly labels **`@<agent-id>` + `Self-Claimed`** or **`by @<assigner>`**.

### 4. `codex` & `pi` Control Deck + Live Model Scanner
- **First-class `codex` and `pi` support**: Auto-probes local & WSL binaries/versions, per-agent `sandbox` (`codex`) or `--tools`/`--thinking` (`pi`), custom system prompt append, pause switch, and per-agent concurrency lock.
- **Live Auto-Scanned Model Picker (Zero Manual Typing)**:
  - `pi`: Runs `pi --list-models` to discover all configured providers & models (with context window and `THINK` badges).
  - `codex`: Reads `~/.codex/config.toml` (`model` field only) and `~/.codex/models_cache.json`.
  - **Never reads or exposes API keys or credentials.**
- **Live Streaming Console**: Streams `codex exec --json` / `pi --mode json --no-session` over SSE with instant **`STRUCTURED`** / **`RAW`** toggle and one-click **Stop & Release**.

### 5. Lightweight Worktrees + Merge Agent Coordinator
- **Zero-Bloat Isolation**: Agents set to `isolation: worktree` run in `<repo>/.pboard-worktrees/<agent-id>` (`pboard/<agent-id>`), sharing `.git` object storage and automatically adding `.pboard-worktrees/` to `.git/info/exclude`.
- **Non-Destructive Conflict Preflight**: Uses `git merge-tree --write-tree` to preview `CLEAN` vs `CONFLICT` before touching your working tree.
- **Merge Agent + Auto-Cleanup**: Dispatch a dedicated **Merge Agent** (e.g. `codex-merger`) to resolve conflicts semantically, verify tests, merge into `main`, and prune temporary worktrees/branches — or use one-click **Fast Git Merge** when clean.

### 6. Cross-Platform & Windows + WSL Support
- Single native binary for **macOS / Linux / Windows** (`bin/pboard.exe`).
- **Windows Native & WSL as First-Class Equals**: Each agent independently selects `runtime: native` or `runtime: wsl` (optional `wsl_distro` like `Ubuntu`). Automatically translates paths between `D:\Proj` / `\\wsl.localhost\Ubuntu\...` and `/mnt/d/Proj` / `/home/...`.

---

## Quick Start (Zero-to-Running Guide for All Platforms)

> Never installed Go or Node.js before? Follow Step 0 below — takes ~3 minutes.

### Step 0: Install Prerequisites (Go 1.24+, Node.js 20+, pnpm)

#### 1) Install Go (1.24 or newer)

- **macOS**:
  - With Homebrew (recommended):
    ```bash
    brew install go
    ```
  - Without Homebrew: Download the `.pkg` installer from [go.dev/dl](https://go.dev/dl/) (`arm64` for Apple Silicon, `amd64` for Intel) and run it.

- **Windows (PowerShell / CMD)**:
  - With `winget` (built into Windows 10/11, recommended):
    ```powershell
    winget install --id GoLang.Go -e
    ```
  - Or download `go1.xx.x.windows-amd64.msi` from [go.dev/dl](https://go.dev/dl/) and double-click to install.
  - **Important**: Close and reopen PowerShell after installing so `PATH` refreshes.

- **Linux / WSL (Ubuntu / Debian)**:
  > Note: Distro `apt install golang` is often older than 1.24. Install the official binary tarball:
  ```bash
  # Replace amd64 with arm64 on ARM machines
  curl -LO https://go.dev/dl/go1.24.4.linux-amd64.tar.gz
  sudo rm -rf /usr/local/go
  sudo tar -C /usr/local -xzf go1.24.4.linux-amd64.tar.gz

  # Add to PATH (use ~/.zshrc if using zsh)
  echo 'export PATH="/usr/local/go/bin:$PATH"' >> ~/.bashrc
  source ~/.bashrc
  ```

- **Verify Go**:
  ```bash
  go version
  # Expected: go version go1.24.x ...
  ```
  *(Optional — mainland China network mirror: `go env -w GOPROXY=https://goproxy.cn,direct`)*

#### 2) Install Node.js (20+) & pnpm

- **macOS**:
  ```bash
  brew install node
  npm install -g pnpm
  ```
- **Windows (PowerShell)**:
  ```powershell
  winget install --id OpenJS.NodeJS.LTS -e
  # Reopen PowerShell, then:
  npm install -g pnpm
  ```
  *(Or install LTS directly from [nodejs.org](https://nodejs.org/).)*
- **Linux / WSL (Ubuntu / Debian)**:
  ```bash
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
  sudo npm install -g pnpm
  ```
- **Verify**:
  ```bash
  node -v   # >= v20.x
  pnpm -v
  ```

- **Optional**: Install `codex` and/or `pi` if you want to launch/manage agents directly from the **06 Agent Deck** tab (all other views, CLI, and MCP work standalone without them).

---

### Step 1: Clone & Build

```bash
git clone https://github.com/Vangalle/Project-Board.git
cd Project-Board
```

**macOS / Linux / WSL**:
```bash
# Build Go backend single binary (-> bin/pboard)
make build
# Equivalent to: go build -trimpath -ldflags="-s -w" -o bin/pboard ./cmd/pboard

# Build Web UI static bundle (-> web/dist)
make build-web
# Equivalent to: cd web && pnpm install && pnpm build && cd ..
```

**Windows (PowerShell — no `make` required)**:
```powershell
# Build Go backend single binary (-> bin\pboard.exe)
go build -trimpath -ldflags="-s -w" -o bin\pboard.exe .\cmd\pboard

# Build Web UI static bundle (-> web\dist)
cd web
pnpm install
pnpm build
cd ..
```

> Cross-compile Windows binary from macOS/Linux anytime: `make build-windows` (`bin/pboard.exe`).

---

### Step 2: Run the Built-In Demo Project

The repo includes a full sample project in [`examples/demo-project`](./examples/demo-project):

**macOS / Linux / WSL**:
```bash
./bin/pboard serve \
  --index ./examples/demo-project/project-board.index.md \
  --ui-dir ./web/dist \
  --addr :8080
```

**Windows (PowerShell)**:
```powershell
.\bin\pboard.exe serve `
  --index .\examples\demo-project\project-board.index.md `
  --ui-dir .\web\dist `
  --addr :8080
```

Open **http://127.0.0.1:8080/?lang=en** (switch themes or toggle **`EN / 中`** anytime in the top bar).

---

### Step 3: Initialize Your Own Project

**macOS / Linux / WSL**:
```bash
./bin/pboard init --dir /path/to/your-project --title "My Project"

./bin/pboard serve \
  --index /path/to/your-project/project-board.index.md \
  --ui-dir /path/to/Project-Board/web/dist \
  --addr :8080
```

**Windows (PowerShell)**:
```powershell
.\bin\pboard.exe init --dir D:\Projects\my-app --title "My App"

.\bin\pboard.exe serve `
  --index D:\Projects\my-app\project-board.index.md `
  --ui-dir .\web\dist `
  --addr :8080
```

> By default, the directory containing `project-board.index.md` defines the project scope (`scope: "."`), or point `scope` in frontmatter to any root folder.

### Troubleshooting (FAQ)

| Issue | Solution |
|---|---|
| `go: command not found` after installation | Close and reopen your terminal; on Linux/WSL ensure `/usr/local/go/bin` is in `PATH`. |
| `go build` hangs fetching modules | Set a proxy mirror if behind restricted networks: `go env -w GOPROXY=https://goproxy.cn,direct`. |
| `make` is not recognized on Windows | Use the native Windows PowerShell `go build` & `pnpm build` commands in Step 1 above. |
| Port `:8080` already in use | Pass another port, e.g. `--addr :9090`, and open `http://127.0.0.1:9090`. |
| UI changes don't appear after `git pull` | Re-run `cd web && pnpm build` to rebuild `web/dist` and hard-refresh the browser. |

---

## Connect Your Terminal Agents

### Option A: Official MCP Server (Recommended)

**1. Stdio Mode** (for Codex, Antigravity, Cursor, or any MCP-compatible client):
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

**2. Streamable HTTP Mode** (automatically exposed by `pboard serve`):
```text
http://127.0.0.1:8080/mcp
```

Exposes 18 MCP tools (`get_board`, `get_timeline`, `get_tree`, `list_pending_tasks`, `create_goal`, `update_goal`, `create_task` with `parent_task` & `auto_claim: true`, `claim_task`, `assign_task`, `update_task`, `complete_task`, `release_task`, `post_comm`, `list_comms`, `mark_comm_read`, `validate_board`, `get_architectures`, `save_architecture`) plus the protocol resource `pboard://protocol/prompt`.

### Option B: CLI & Prompt Injection

```bash
# Print full protocol specification prompt for any terminal agent
./bin/pboard prompt --index /path/to/project-board.index.md

# Print concise snippet for AGENTS.md
./bin/pboard prompt --snippet --index /path/to/project-board.index.md

# Everyday CLI commands
./bin/pboard board
./bin/pboard task create --goal G-001 --title "..." --agent codex-backend --auto-claim
./bin/pboard task claim T-004 --agent pi-frontend
./bin/pboard task complete T-004 --agent pi-frontend --commits abc1234 --summary "Done"
./bin/pboard comm post --from codex-backend --to pi-frontend --kind handoff --body "API ready"
./bin/pboard validate
./bin/pboard watch --agent codex-backend --auto-claim
```

---

## File Protocol Layout

Full specification: [`prompts/AGENT_PROTOCOL.md`](./prompts/AGENT_PROTOCOL.md)

```text
<project-root>/
├── project-board.index.md          # Project North Star, scope, stalled_after_hours, agent registry
└── .pboard/
    ├── architecture.md             # Mermaid architecture diagram + nodes ↔ goals/tasks progress bindings
    ├── goals/G-001.md              # Multi-level sub-goals (parent_goal tree + inherits_from DAG + arch_nodes)
    ├── tasks/T-001.md              # Multi-level tasks (parent_task, 5 status tags, assignee/claim, commits, arch_nodes)
    └── comms/M-*.md                # File-backed inter-agent messages (handoff, claim, blocker, review, merge)
```

---

## HTTP REST & SSE API Overview

| Endpoint | Method | Description |
|---|---|---|
| `/api/v1/snapshot` | `GET` | Full in-memory snapshot (project, goals, tasks, comms, summary, validation) |
| `/api/v1/board` | `GET` | 5-column Kanban payload (`goal_id` / `agent_id` / `q` filters) |
| `/api/v1/swimlanes` | `GET` | Swimlanes view (`?group_by=goal\|agent\|priority`) |
| `/api/v1/graph/timeline` | `GET` | Branching & merging Timeline DAG |
| `/api/v1/graph/tree` | `GET` | Hierarchical `Project → Sub-Goals → Tasks` tree |
| `/api/v1/goals`, `/api/v1/tasks` | `GET`/`POST`/`PATCH`/`DELETE` | Sub-goal and task CRUD |
| `/api/v1/tasks/{id}/assign` | `POST` | Assign task → writes `comms/` + SSE broadcast + triggers auto-claim |
| `/api/v1/tasks/{id}/claim` | `POST` | Atomic concurrency-safe task claim |
| `/api/v1/tasks/{id}/complete` | `POST` | Complete task with linked `git_commits` & `code_files` |
| `/api/v1/comms` | `GET`/`POST` | Read/write `.pboard/comms/` messages |
| `/api/v1/architectures` | `GET`/`POST`/`PUT`/`DELETE` | Read/save/delete `.pboard/architecture.md` Mermaid diagrams & node progress bindings |
| `/api/v1/agents/control` | `GET` | Agent Deck state (engine probes, WSL distros, active runs, worktrees) |
| `/api/v1/agents/models` | `GET` | Live model discovery for `codex` / `pi` (Native or WSL) |
| `/api/v1/agents/{id}/run` / `stop` / `preview` | `POST` | Launch, stop, or dry-run preview `codex` / `pi` execution |
| `/api/v1/worktrees/{agentId}/merge` / `clean` | `POST` | Trigger Merge Agent, Fast Git Merge, or worktree cleanup |
| `/api/v1/events` | `GET` | Live SSE stream (disk changes, claims, live agent JSONL output) |
| `/api/v1/validate`, `/api/v1/prompt` | `GET` | Schema/DAG validator & canonical agent prompt |
| `/mcp` | `GET`/`POST` | Official Streamable HTTP MCP endpoint |

---

## Development & Testing

```bash
# Run full Go test suite with race detector (concurrent claims, 72h stall, real Git worktrees & conflict preflight, WSL paths, MCP e2e)
make test

# Frontend hot-reload dev server (Vite proxies /api and /mcp to :8080)
cd web && pnpm dev
```

---

## License

[MIT + NO CLAUDE License (`MITNC-1.0`)](./LICENSE) (`LicenseRef-MITNC-1.0`) © 2026 Vangalle

> Permissive MIT-style terms for everyone — **except Anthropic, PBC** (including its affiliates, personnel acting on its behalf, crawlers, training/evaluation pipelines, products, and internal research models). See [`LICENSE`](./LICENSE) for full terms.
