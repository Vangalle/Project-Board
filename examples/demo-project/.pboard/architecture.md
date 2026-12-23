---
id: architecture
title: Project-Board 系统架构设计
order: 1
updated_at: 2026-12-23T02:50:00Z
nodes:
  yaml_parser:
    label: YAML Frontmatter 解析器 & 原子写入
    tasks:
      - T-001
  mcp_server:
    label: MCP Server & Agent 自动认领层
    goals:
      - G-002
  worktree_ops:
    label: Worktree 并发隔离 & Runner 调度
    goals:
      - G-006
  web_kanban:
    label: Web 极客看板 / 树图 / 时间线 UI
    goals:
      - G-003
  release_pipeline:
    label: v1.0 全平台合并与发布流水线
    goals:
      - G-007
  validation_tests:
    label: 多层树图与环路校验单元测试
---

```mermaid
flowchart TB
  subgraph UI["前端交互层 (React + Tailwind)"]
    web_kanban["Web 极客看板 / 树图 / 时间线 UI"]
  end

  subgraph Engine["协作引擎层 (Go HTTP + SSE + MCP)"]
    mcp_server["MCP Server & Agent 自动认领层"]
    worktree_ops["Worktree 并发隔离 & Runner 调度"]
  end

  subgraph Core["文件真相源层 (.pboard/*.md)"]
    yaml_parser["YAML Frontmatter 解析器 & 原子写入"]
    validation_tests["多层树图与环路校验单元测试"]
  end

  subgraph Release["交付发布层"]
    release_pipeline["v1.0 全平台合并与发布流水线"]
  end

  web_kanban --> mcp_server
  mcp_server --> yaml_parser
  mcp_server --> worktree_ops
  worktree_ops --> yaml_parser
  yaml_parser --> validation_tests
  validation_tests --> release_pipeline
  web_kanban --> release_pipeline
```

## 进度联动说明

- 本架构图通过 YAML Frontmatter 的 `nodes` 字段与各任务/分目标文件的 `arch_nodes` 字段双向绑定。
- 节点颜色根据关联任务的实时状态自动着色：绿色=已完成、橙色=开发中、蓝色=已分配、红色=有搁置、灰色=未开始。
