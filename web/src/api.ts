import type {
  AgentConfig,
  AgentControlState,
  AgentRun,
  ArchNodeBinding,
  ArchitectureDoc,
  BoardSnapshot,
  CodeFileRef,
  CommKind,
  CommMessage,
  DispatchRecord,
  Goal,
  ModelScanResult,
  PreviewRunResult,
  SwimlaneGroupBy,
  SwimlaneView,
  Task,
  TaskStatus,
  TimelineGraph,
  TreeGraph,
  WorktreeStatus,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  getSnapshot: () => request<BoardSnapshot>('/api/v1/snapshot'),
  reload: () => request<BoardSnapshot>('/api/v1/reload', { method: 'POST' }),
  getSwimlanes: (groupBy: SwimlaneGroupBy) =>
    request<SwimlaneView>(`/api/v1/swimlanes?group_by=${encodeURIComponent(groupBy)}`),
  getTree: () => request<TreeGraph>('/api/v1/graph/tree'),
  getTimeline: () => request<TimelineGraph>('/api/v1/graph/timeline'),
  getDispatches: () => request<{ dispatches: DispatchRecord[] }>('/api/v1/dispatches'),
  getPrompt: () =>
    request<{ protocol_prompt: string; agents_snippet: string }>('/api/v1/prompt'),

  createGoal: (body: {
    id?: string;
    title: string;
    parent_goal?: string;
    inherits_from?: string[];
    timeline_branch?: string;
    era?: string;
    owner_agent?: string;
    arch_nodes?: string[];
    body?: string;
  }) => request<Goal>('/api/v1/goals', { method: 'POST', body: JSON.stringify(body) }),

  updateGoal: (
    id: string,
    patch: {
      title?: string;
      status?: Goal['status'];
      order?: number;
      parent_goal?: string;
      inherits_from?: string[];
      timeline_branch?: string;
      era?: string;
      owner_agent?: string;
      arch_nodes?: string[];
      body?: string;
    }
  ) =>
    request<Goal>(`/api/v1/goals/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteGoal: (id: string) =>
    request<void>(`/api/v1/goals/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  createTask: (body: {
    id?: string;
    goal_id: string;
    parent_task?: string;
    title: string;
    priority?: string;
    assignee?: string;
    created_by?: string;
    auto_claim?: boolean;
    arch_nodes?: string[];
    tags?: string[];
    code_files?: CodeFileRef[];
    body?: string;
  }) => request<Task>('/api/v1/tasks', { method: 'POST', body: JSON.stringify(body) }),

  updateTask: (
    id: string,
    patch: {
      goal_id?: string;
      parent_task?: string;
      title?: string;
      status?: TaskStatus;
      priority?: string;
      assignee?: string;
      progress_note?: string;
      actor?: string;
      add_code_files?: CodeFileRef[];
      add_git_commits?: string[];
      arch_nodes?: string[];
      body?: string;
    }
  ) =>
    request<Task>(`/api/v1/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  assignTask: (id: string, agentId: string, actor = 'user') =>
    request<Task>(`/api/v1/tasks/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ agent_id: agentId, actor }),
    }),

  claimTask: (id: string, agentId: string, leaseMinutes = 0) =>
    request<Task>(`/api/v1/tasks/${encodeURIComponent(id)}/claim`, {
      method: 'POST',
      body: JSON.stringify({ agent_id: agentId, lease_minutes: leaseMinutes }),
    }),

  completeTask: (
    id: string,
    payload: {
      agent_id?: string;
      summary?: string;
      git_commits?: string[];
      code_files?: CodeFileRef[];
    }
  ) =>
    request<Task>(`/api/v1/tasks/${encodeURIComponent(id)}/complete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  releaseTask: (id: string, agentId = 'user', reason = '') =>
    request<Task>(`/api/v1/tasks/${encodeURIComponent(id)}/release`, {
      method: 'POST',
      body: JSON.stringify({ agent_id: agentId, reason }),
    }),

  deleteTask: (id: string) =>
    request<void>(`/api/v1/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  postComm: (payload: {
    task_id?: string;
    goal_id?: string;
    from_agent: string;
    to_agent: string;
    kind: CommKind;
    body: string;
  }) =>
    request<CommMessage>('/api/v1/comms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // --- Architecture Diagrams (Mermaid + Progress Binding) ---
  getArchitectures: () =>
    request<{ version: number; architectures: ArchitectureDoc[] }>('/api/v1/architectures'),
  saveArchitecture: (payload: {
    id?: string;
    title: string;
    order?: number;
    nodes?: Record<string, ArchNodeBinding>;
    body?: string;
    mermaid?: string;
  }) =>
    request<ArchitectureDoc>('/api/v1/architectures', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteArchitecture: (id: string) =>
    request<void>(`/api/v1/architectures/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // --- Agent Control Panel & Worktree / Merge ---
  getAgentControl: () => request<AgentControlState>('/api/v1/agents/control'),
  scanModels: (params: {
    engine: string;
    runtime?: string;
    wsl_distro?: string;
    binary_path?: string;
  }) => {
    const qs = new URLSearchParams();
    qs.set('engine', params.engine);
    if (params.runtime) qs.set('runtime', params.runtime);
    if (params.wsl_distro) qs.set('wsl_distro', params.wsl_distro);
    if (params.binary_path) qs.set('binary_path', params.binary_path);
    return request<ModelScanResult>(`/api/v1/agents/models?${qs.toString()}`);
  },
  registerAgent: (cfg: AgentConfig) =>
    request<AgentConfig[]>('/api/v1/agents', { method: 'POST', body: JSON.stringify(cfg) }),
  deleteAgent: (id: string) =>
    request<AgentConfig[]>(`/api/v1/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  pauseAgent: (id: string, paused: boolean) =>
    request<AgentConfig>(`/api/v1/agents/${encodeURIComponent(id)}/pause`, {
      method: 'POST',
      body: JSON.stringify({ paused }),
    }),
  previewAgentRun: (id: string, payload: { task_id?: string; prompt?: string }) =>
    request<PreviewRunResult>(`/api/v1/agents/${encodeURIComponent(id)}/preview`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runAgent: (id: string, payload: { task_id?: string; prompt?: string; claim?: boolean }) =>
    request<AgentRun>(`/api/v1/agents/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  stopAgent: (id: string, releaseTask = false) =>
    request<AgentRun>(`/api/v1/agents/${encodeURIComponent(id)}/stop`, {
      method: 'POST',
      body: JSON.stringify({ release_task: releaseTask }),
    }),
  getRun: (runId: string) =>
    request<AgentRun>(`/api/v1/runs/${encodeURIComponent(runId)}`),
  ensureWorktree: (agentId: string, baseBranch = '') =>
    request<WorktreeStatus>(`/api/v1/worktrees/${encodeURIComponent(agentId)}/ensure`, {
      method: 'POST',
      body: JSON.stringify({ base_branch: baseBranch }),
    }),
  mergeWorktree: (
    agentId: string,
    payload: {
      mode: 'agent' | 'direct';
      merger_agent_id?: string;
      target_branch?: string;
      auto_clean?: boolean;
    }
  ) =>
    request<{ mode: string; merged?: boolean; output?: string; run?: AgentRun; worktree?: WorktreeStatus }>(
      `/api/v1/worktrees/${encodeURIComponent(agentId)}/merge`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  cleanWorktree: (agentId: string, deleteBranch = true) =>
    request<{ cleaned: boolean; worktree: WorktreeStatus }>(
      `/api/v1/worktrees/${encodeURIComponent(agentId)}/clean`,
      { method: 'POST', body: JSON.stringify({ delete_branch: deleteBranch }) }
    ),
};
