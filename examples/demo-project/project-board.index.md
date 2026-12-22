---
schema_version: "1.0"
id: demo-project
title: Project-Board 多 Agent 协同示范项目
status: active
scope: ../..
board_dir: .pboard
stalled_after_hours: 72
agents:
  - id: codex-backend
    name: Codex 后端 Agent
    role: backend & architecture
    color: '#ff5c1a'
    capabilities:
      - go
      - api
      - storage
      - testing
    auto_claim: true
    engine: codex
    sandbox: workspace-write
    isolation: worktree
    trigger:
      type: none
  - id: pi-frontend
    name: Pi 前端 Agent
    role: web UI & visualization
    color: '#38bdf8'
    capabilities:
      - react
      - typescript
      - css
      - svg
    auto_claim: true
    engine: pi
    tools: read,write,edit,bash
    thinking: medium
    isolation: worktree
    trigger:
      type: none
  - id: codex-merger
    name: Merge 合并协调 Agent
    role: branch merge & conflict resolution
    color: '#10b981'
    capabilities:
      - git
      - merge
      - conflict-resolution
      - verification
    auto_claim: false
    engine: codex
    sandbox: workspace-write
    isolation: shared
    is_merger: true
    trigger:
      type: none
created_at: 2026-12-22T02:11:36Z
updated_at: 2026-12-22T02:11:36Z
---

# Project-Board 多 Agent 协同示范项目 — 项目总目标

## 核心愿景
请在此描述本项目的总体目标、核心交付物与验收标准。
