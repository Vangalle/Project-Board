export type TaskStatus =
  | 'unassigned'
  | 'assigned'
  | 'in_progress'
  | 'stalled'
  | 'completed';

export type GoalStatus = 'planned' | 'active' | 'completed' | 'archived';

export type G4Palette = 'braun' | 'amber' | 'titanium' | 'light';
export type ViewTab = 'kanban' | 'swimlanes' | 'timeline' | 'tree' | 'comms' | 'agents';
export type SwimlaneGroupBy = 'goal' | 'agent' | 'priority';

export interface StatusMeta {
  code: TaskStatus;
  label_zh: string;
  label_en: string;
  order: number;
}

export interface AgentTrigger {
  type: string;
  command?: string;
  webhook_url?: string;
  timeout_seconds?: number;
}

export interface AgentConfig {
  id: string;
  name: string;
  role?: string;
  color?: string;
  capabilities?: string[];
  auto_claim: boolean;
  paused?: boolean;
  engine?: 'codex' | 'pi' | 'none' | string;
  runtime?: 'native' | 'wsl' | string;
  wsl_distro?: string;
  binary_path?: string;
  model?: string;
  provider?: string;
  sandbox?: string;
  tools?: string;
  thinking?: string;
  isolation?: 'shared' | 'worktree' | string;
  base_branch?: string;
  is_merger?: boolean;
  system_prompt_append?: string;
  timeout_seconds?: number;
  trigger?: AgentTrigger;
}

export interface EngineProbe {
  engine: string;
  runtime: 'native' | 'wsl' | string;
  wsl_distro?: string;
  available: boolean;
  path?: string;
  version?: string;
  error?: string;
}

export interface WorktreeStatus {
  agent_id: string;
  path: string;
  branch: string;
  base_branch: string;
  exists: boolean;
  ahead_commits: number;
  behind_commits: number;
  dirty_files: number;
  changed_files?: string[];
  merge_status: 'up_to_date' | 'clean' | 'conflict' | 'dirty' | 'missing' | 'no_git';
  conflict_info?: string;
}

export interface AgentRunEvent {
  seq: number;
  timestamp: string;
  stream: 'stdout' | 'stderr' | 'system';
  kind: 'info' | 'message' | 'tool' | 'error' | 'raw';
  summary: string;
  raw?: string;
}

export interface AgentRun {
  id: string;
  agent_id: string;
  engine: string;
  runtime?: 'native' | 'wsl' | string;
  wsl_distro?: string;
  mode: 'task' | 'merge' | 'custom' | string;
  task_id?: string;
  source_branch?: string;
  target_branch?: string;
  work_dir: string;
  command: string;
  prompt: string;
  status: 'running' | 'succeeded' | 'failed' | 'stopped';
  exit_code: number;
  error?: string;
  last_message?: string;
  started_at: string;
  finished_at?: string;
  duration_ms?: number;
  events?: AgentRunEvent[];
  event_count: number;
}

export interface AgentControlState {
  host_os: string;
  wsl_available: boolean;
  wsl_distros: string[];
  engines: EngineProbe[];
  agents: AgentConfig[];
  active_runs: Record<string, AgentRun>;
  runs: AgentRun[];
  worktrees: WorktreeStatus[];
  is_git_repo: boolean;
  base_branch: string;
}

export interface PreviewRunResult {
  agent_id: string;
  engine: string;
  runtime: string;
  wsl_distro?: string;
  binary: string;
  work_dir: string;
  args: string[];
  command: string;
  prompt: string;
}

export interface ModelInfo {
  id: string;
  provider?: string;
  name: string;
  description?: string;
  context?: string;
  max_out?: string;
  thinking?: boolean;
  images?: boolean;
  efforts?: string[];
  is_default?: boolean;
}

export interface ModelScanResult {
  engine: string;
  runtime: string;
  wsl_distro?: string;
  source: string;
  models: ModelInfo[];
  error?: string;
}

export interface ProjectIndex {
  schema_version: string;
  id: string;
  title: string;
  status?: string;
  scope: string;
  board_dir: string;
  git_repo?: string;
  stalled_after_hours: number;
  agents: AgentConfig[];
  created_at: string;
  updated_at: string;
  body: string;
  index_file_path: string;
  resolved_scope: string;
  resolved_board_dir: string;
  resolved_git_repo: string;
}

export interface GoalProgress {
  total: number;
  completed: number;
  in_progress: number;
  assigned: number;
  unassigned: number;
  stalled: number;
  percent: number;
  by_status: Record<TaskStatus, number>;
}

export interface Goal {
  id: string;
  title: string;
  status: GoalStatus;
  order: number;
  parent_goal?: string;
  inherits_from?: string[];
  timeline_branch?: string;
  era?: string;
  owner_agent?: string;
  arch_nodes?: string[];
  tags?: string[];
  created_by?: string;
  created_at: string;
  updated_at: string;
  target_date?: string | null;
  body: string;
  file_path: string;
  progress: GoalProgress;
  depth?: number;
  child_goal_count?: number;
  ancestor_ids?: string[];
}

export interface CodeFileRef {
  path: string;
  lines?: string;
  symbol?: string;
  exists?: boolean;
}

export interface GitCommitInfo {
  hash: string;
  short_hash: string;
  subject: string;
  author: string;
  date: string;
  files_changed?: string[];
  valid: boolean;
}

export interface Task {
  id: string;
  goal_id: string;
  parent_task?: string;
  title: string;
  status: TaskStatus;
  priority: string;
  assignee?: string;
  assigned_by?: string;
  claimed_by?: string;
  claimed_at?: string | null;
  lease_expires_at?: string | null;
  depends_on?: string[];
  code_files?: CodeFileRef[];
  git_commits?: string[];
  arch_nodes?: string[];
  tags?: string[];
  created_by?: string;
  created_at: string;
  assigned_at?: string | null;
  started_at?: string | null;
  last_activity_at: string;
  completed_at?: string | null;
  revision: number;
  body: string;
  file_path: string;
  effective_status: TaskStatus;
  status_label_zh: string;
  status_label_en: string;
  is_auto_stalled: boolean;
  stalled_hours?: number;
  enriched_commits?: GitCommitInfo[];
  goal_title?: string;
  parent_task_title?: string;
  depth?: number;
  subtask_count?: number;
  subtask_progress?: GoalProgress;
  claim_source?: 'self' | 'assigned' | '';
}

export type CommKind =
  | 'handoff'
  | 'question'
  | 'update'
  | 'claim_request'
  | 'claim_ack'
  | 'review'
  | 'blocker';

export interface CommMessage {
  id: string;
  task_id?: string;
  goal_id?: string;
  from_agent: string;
  to_agent: string;
  kind: CommKind;
  created_at: string;
  read_by?: string[];
  body: string;
  file_path: string;
}

export interface DispatchRecord {
  id: string;
  task_id: string;
  agent_id: string;
  method: string;
  status: string;
  output?: string;
  error?: string;
  triggered_at: string;
  finished_at?: string;
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  file: string;
  field?: string;
  message: string;
  hint?: string;
}

export interface BoardSummary {
  total_goals: number;
  completed_goals: number;
  total_tasks: number;
  completed_tasks: number;
  stalled_tasks: number;
  percent: number;
  by_status: Record<TaskStatus, number>;
  by_agent: Record<string, number>;
}

export interface ArchNodeBinding {
  label?: string;
  goals?: string[];
  tasks?: string[];
}

export interface ArchNodeState {
  node_id: string;
  label?: string;
  status: TaskStatus;
  progress: GoalProgress;
  goal_ids?: string[];
  task_ids?: string[];
}

export interface ArchSummary {
  total_nodes: number;
  completed_nodes: number;
  in_progress_nodes: number;
  assigned_nodes: number;
  stalled_nodes: number;
  unassigned_nodes: number;
  percent: number;
}

export interface ArchitectureDoc {
  id: string;
  title: string;
  order?: number;
  nodes?: Record<string, ArchNodeBinding>;
  updated_at?: string;
  body: string;
  mermaid: string;
  file_path: string;
  node_states: Record<string, ArchNodeState>;
  summary: ArchSummary;
}

export interface BoardSnapshot {
  version: number;
  loaded_at: string;
  project: ProjectIndex;
  goals: Goal[];
  tasks: Task[];
  comms: CommMessage[];
  architectures: ArchitectureDoc[];
  summary: BoardSummary;
  status_catalog: StatusMeta[];
  validation_issues?: ValidationIssue[];
}

export interface Swimlane {
  id: string;
  title: string;
  subtitle?: string;
  meta?: Record<string, unknown>;
  progress?: GoalProgress;
  columns: Record<TaskStatus, Task[]>;
  total: number;
}

export interface SwimlaneView {
  version: number;
  group_by: SwimlaneGroupBy;
  status_catalog: StatusMeta[];
  lanes: Swimlane[];
}

export interface TreeNode {
  id: string;
  kind: 'project' | 'goal' | 'task';
  title: string;
  status: string;
  status_label_zh?: string;
  goal_id?: string;
  parent_id?: string;
  depth?: number;
  assignee?: string;
  priority?: string;
  timeline_branch?: string;
  era?: string;
  is_auto_stalled?: boolean;
  stalled_hours?: number;
  code_files_count?: number;
  git_commits_count?: number;
  progress?: GoalProgress;
  subtask_progress?: GoalProgress;
  children?: TreeNode[];
}

export interface TreeGraph {
  version: number;
  root: TreeNode;
}

export interface TimelineBranch {
  name: string;
  lane_index: number;
  is_main: boolean;
  color: string;
  goal_count: number;
}

export interface TimelineTaskSummary {
  id: string;
  title: string;
  parent_task?: string;
  depth?: number;
  subtask_count?: number;
  effective_status: TaskStatus;
  status_label_zh: string;
  assignee?: string;
  priority?: string;
  is_auto_stalled?: boolean;
  commits_count: number;
}

export interface TimelineNode {
  id: string;
  title: string;
  status: GoalStatus;
  era?: string;
  branch: string;
  parent_goal?: string;
  child_goal_ids?: string[];
  depth?: number;
  lane_index: number;
  step: number;
  topology_role: 'origin' | 'continuation' | 'fork' | 'merge';
  owner_agent?: string;
  inherits_from?: string[];
  progress: GoalProgress;
  tasks: TimelineTaskSummary[];
}

export interface TimelineEdge {
  id: string;
  from_goal_id: string;
  to_goal_id: string;
  from_branch: string;
  to_branch: string;
  from_lane: number;
  to_lane: number;
  edge_type: 'mainline' | 'branch_fork' | 'branch_merge' | 'same_branch' | 'cross_branch';
}

export interface TimelineGraph {
  version: number;
  project_id: string;
  project_title: string;
  has_cycle: boolean;
  max_step: number;
  branches: TimelineBranch[];
  eras: string[];
  nodes: TimelineNode[];
  edges: TimelineEdge[];
}

export interface LiveEventToast {
  id: string;
  type: string;
  message: string;
  timestamp: string;
}
