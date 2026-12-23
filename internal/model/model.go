package model

import "time"

// TaskStatus represents the five canonical progress tags of a task.
type TaskStatus string

const (
	StatusUnassigned TaskStatus = "unassigned"  // 未分配
	StatusAssigned   TaskStatus = "assigned"    // 已分配/未开始
	StatusInProgress TaskStatus = "in_progress" // 任务中
	StatusCompleted  TaskStatus = "completed"   // 已完成
	StatusStalled    TaskStatus = "stalled"     // 已搁置 (进行一段时间后再未推进超过 3 天)
)

// AllTaskStatuses returns all valid statuses in Kanban column order.
var AllTaskStatuses = []TaskStatus{
	StatusUnassigned,
	StatusAssigned,
	StatusInProgress,
	StatusStalled,
	StatusCompleted,
}

// StatusMeta provides bilingual display metadata for UI rendering.
type StatusMeta struct {
	Code    TaskStatus `json:"code"`
	LabelZH string     `json:"label_zh"`
	LabelEN string     `json:"label_en"`
	Order   int        `json:"order"`
}

// StatusCatalog maps each TaskStatus to its metadata.
var StatusCatalog = map[TaskStatus]StatusMeta{
	StatusUnassigned: {Code: StatusUnassigned, LabelZH: "未分配", LabelEN: "Unassigned", Order: 0},
	StatusAssigned:   {Code: StatusAssigned, LabelZH: "已分配/未开始", LabelEN: "Assigned / Not Started", Order: 1},
	StatusInProgress: {Code: StatusInProgress, LabelZH: "任务中", LabelEN: "In Progress", Order: 2},
	StatusStalled:    {Code: StatusStalled, LabelZH: "已搁置", LabelEN: "Stalled", Order: 3},
	StatusCompleted:  {Code: StatusCompleted, LabelZH: "已完成", LabelEN: "Completed", Order: 4},
}

// GoalStatus represents the lifecycle state of a sub-goal.
type GoalStatus string

const (
	GoalPlanned   GoalStatus = "planned"
	GoalActive    GoalStatus = "active"
	GoalCompleted GoalStatus = "completed"
	GoalArchived  GoalStatus = "archived"
)

// AgentTrigger defines how the backend optionally wakes up an agent on task assignment.
type AgentTrigger struct {
	Type           string            `yaml:"type" json:"type"`                                           // "none" | "command" | "webhook"
	Command        string            `yaml:"command,omitempty" json:"command,omitempty"`                 // Shell command template supporting {{task_id}}, {{task_file}}, {{agent_id}}, {{goal_id}}, {{project_dir}}, {{api_url}}
	WebhookURL     string            `yaml:"webhook_url,omitempty" json:"webhook_url,omitempty"`         // HTTP POST webhook URL
	Headers        map[string]string `yaml:"headers,omitempty" json:"headers,omitempty"`                 // Optional webhook headers
	TimeoutSeconds int               `yaml:"timeout_seconds,omitempty" json:"timeout_seconds,omitempty"` // Execution timeout (default 30s)
}

// AgentConfig defines a registered agent in index.md.
type AgentConfig struct {
	ID                 string       `yaml:"id" json:"id"`
	Name               string       `yaml:"name" json:"name"`
	Role               string       `yaml:"role,omitempty" json:"role,omitempty"` // e.g. "backend", "frontend", "merger", "reviewer"
	Color              string       `yaml:"color,omitempty" json:"color,omitempty"`
	Capabilities       []string     `yaml:"capabilities,omitempty" json:"capabilities,omitempty"`
	AutoClaim          bool         `yaml:"auto_claim" json:"auto_claim"`
	Paused             bool         `yaml:"paused,omitempty" json:"paused"`
	Engine             string       `yaml:"engine,omitempty" json:"engine,omitempty"`                         // "codex" | "pi" | "none"
	Runtime            string       `yaml:"runtime,omitempty" json:"runtime,omitempty"`                       // "native" (default) | "wsl"
	WSLDistro          string       `yaml:"wsl_distro,omitempty" json:"wsl_distro,omitempty"`                 // Optional WSL distro name (e.g. "Ubuntu"); empty = default WSL distro
	BinaryPath         string       `yaml:"binary_path,omitempty" json:"binary_path,omitempty"`               // Optional explicit path override (native path or Linux path inside WSL)
	Model              string       `yaml:"model,omitempty" json:"model,omitempty"`                           // Optional model ID
	Provider           string       `yaml:"provider,omitempty" json:"provider,omitempty"`                     // Pi optional provider
	Sandbox            string       `yaml:"sandbox,omitempty" json:"sandbox,omitempty"`                       // Codex: "read-only" | "workspace-write" | "danger-full-access"
	Tools              string       `yaml:"tools,omitempty" json:"tools,omitempty"`                           // Pi: e.g. "read,write,edit,bash" or "read,grep,find,ls"
	Thinking           string       `yaml:"thinking,omitempty" json:"thinking,omitempty"`                     // Pi: off|minimal|low|medium|high|xhigh|max
	Isolation          string       `yaml:"isolation,omitempty" json:"isolation,omitempty"`                   // "shared" | "worktree"
	BaseBranch         string       `yaml:"base_branch,omitempty" json:"base_branch,omitempty"`               // Target branch for worktree/merge (default auto-detected HEAD/main)
	IsMerger           bool         `yaml:"is_merger,omitempty" json:"is_merger"`                             // Designated merge agent
	SystemPromptAppend string       `yaml:"system_prompt_append,omitempty" json:"system_prompt_append,omitempty"`
	TimeoutSeconds     int          `yaml:"timeout_seconds,omitempty" json:"timeout_seconds,omitempty"`       // Default 600s (10 min)
	Trigger            AgentTrigger `yaml:"trigger,omitempty" json:"trigger,omitempty"`
}

// EngineProbe reports whether a local or WSL agent CLI (codex / pi) is available.
type EngineProbe struct {
	Engine    string `json:"engine"`
	Runtime   string `json:"runtime"` // "native" | "wsl"
	WSLDistro string `json:"wsl_distro,omitempty"`
	Available bool   `json:"available"`
	Path      string `json:"path,omitempty"`
	Version   string `json:"version,omitempty"`
	Error     string `json:"error,omitempty"`
}

// ModelInfo describes one discovered model supported by codex or pi.
type ModelInfo struct {
	ID          string   `json:"id"`                     // Value passed to --model (e.g. "openai-codex/gpt-6-astra" for pi, or "gpt-6.3-astra" for codex)
	Provider    string   `json:"provider,omitempty"`     // e.g. "aliyun", "deepseek", "openai-codex", "codex"
	Name        string   `json:"name"`                   // Short model name or display name
	Description string   `json:"description,omitempty"`
	Context     string   `json:"context,omitempty"`      // e.g. "1M", "500K"
	MaxOut      string   `json:"max_out,omitempty"`
	Thinking    bool     `json:"thinking,omitempty"`
	Images      bool     `json:"images,omitempty"`
	Efforts     []string `json:"efforts,omitempty"`      // Supported reasoning efforts
	IsDefault   bool     `json:"is_default,omitempty"`
}

// ModelScanResult is returned by GET /api/v1/agents/models.
type ModelScanResult struct {
	Engine    string      `json:"engine"`
	Runtime   string      `json:"runtime"`
	WSLDistro string      `json:"wsl_distro,omitempty"`
	Source    string      `json:"source"` // e.g. "pi --list-models" or "~/.codex/models_cache.json"
	Models    []ModelInfo `json:"models"`
	Error     string      `json:"error,omitempty"`
}

// WorktreeStatus summarizes an isolated git worktree managed for an agent.
type WorktreeStatus struct {
	AgentID      string   `json:"agent_id"`
	Path         string   `json:"path"`
	Branch       string   `json:"branch"`
	BaseBranch   string   `json:"base_branch"`
	Exists       bool     `json:"exists"`
	AheadCommits int      `json:"ahead_commits"`
	BehindCommits int     `json:"behind_commits"`
	DirtyFiles   int      `json:"dirty_files"`
	ChangedFiles []string `json:"changed_files,omitempty"`
	MergeStatus  string   `json:"merge_status"` // "up_to_date" | "clean" | "conflict" | "dirty" | "missing" | "no_git"
	ConflictInfo string   `json:"conflict_info,omitempty"`
}

// AgentRunEvent is a single structured or raw line streamed from a running codex/pi process.
type AgentRunEvent struct {
	Seq       int       `json:"seq"`
	Timestamp time.Time `json:"timestamp"`
	Stream    string    `json:"stream"` // "stdout" | "stderr" | "system"
	Kind      string    `json:"kind"`   // "info" | "message" | "tool" | "error" | "raw"
	Summary   string    `json:"summary"`
	Raw       string    `json:"raw,omitempty"`
}

// AgentRun tracks one execution of codex or pi managed by the Agent Control Panel.
type AgentRun struct {
	ID             string          `json:"id"`
	AgentID        string          `json:"agent_id"`
	Engine         string          `json:"engine"`
	Runtime        string          `json:"runtime"` // "native" | "wsl"
	WSLDistro      string          `json:"wsl_distro,omitempty"`
	Mode           string          `json:"mode"` // "task" | "merge" | "custom"
	TaskID         string          `json:"task_id,omitempty"`
	SourceBranch   string          `json:"source_branch,omitempty"`
	TargetBranch   string          `json:"target_branch,omitempty"`
	WorkDir        string          `json:"work_dir"`
	Command        string          `json:"command"`
	Prompt         string          `json:"prompt"`
	Status         string          `json:"status"` // "running" | "succeeded" | "failed" | "stopped"
	ExitCode       int             `json:"exit_code"`
	Error          string          `json:"error,omitempty"`
	LastMessage    string          `json:"last_message,omitempty"`
	StartedAt      time.Time       `json:"started_at"`
	FinishedAt     *time.Time      `json:"finished_at,omitempty"`
	DurationMs     int64           `json:"duration_ms,omitempty"`
	Events         []AgentRunEvent `json:"events,omitempty"`
	EventCount     int             `json:"event_count"`
}

// ProjectIndex represents the root index.md file that defines project scope and overall goal.
type ProjectIndex struct {
	SchemaVersion     string        `yaml:"schema_version" json:"schema_version"`
	ID                string        `yaml:"id" json:"id"`
	Title             string        `yaml:"title" json:"title"`
	Status            string        `yaml:"status,omitempty" json:"status,omitempty"`
	Scope             string        `yaml:"scope,omitempty" json:"scope"`                   // Relative to index.md dir or absolute; default "."
	BoardDir          string        `yaml:"board_dir,omitempty" json:"board_dir"`           // Directory containing goals/, tasks/, comms/; default ".pboard"
	GitRepo           string        `yaml:"git_repo,omitempty" json:"git_repo,omitempty"`   // Optional git repo root; defaults to resolved Scope
	StalledAfterHours int           `yaml:"stalled_after_hours,omitempty" json:"stalled_after_hours"` // Default 72 (3 days)
	Agents            []AgentConfig `yaml:"agents,omitempty" json:"agents"`
	CreatedAt         time.Time     `yaml:"created_at,omitempty" json:"created_at"`
	UpdatedAt         time.Time     `yaml:"updated_at,omitempty" json:"updated_at"`

	// Runtime-resolved fields (not stored in YAML frontmatter)
	Body          string `yaml:"-" json:"body"`                     // Markdown body describing overall project goal
	IndexFilePath string `yaml:"-" json:"index_file_path"`          // Absolute path to index.md
	ResolvedScope string `yaml:"-" json:"resolved_scope"`           // Absolute path to project folder scope
	ResolvedBoard string `yaml:"-" json:"resolved_board_dir"`       // Absolute path to board directory
	ResolvedGit   string `yaml:"-" json:"resolved_git_repo"`        // Absolute path to git repository
}

// Goal represents a sub-goal (分目标) stored in goals/<id>.md.
type Goal struct {
	ID             string     `yaml:"id" json:"id"`
	Title          string     `yaml:"title" json:"title"`
	Status         GoalStatus `yaml:"status" json:"status"`
	Order          int        `yaml:"order,omitempty" json:"order"`
	ParentGoal     string     `yaml:"parent_goal,omitempty" json:"parent_goal,omitempty"`         // Hierarchical parent for tree view
	InheritsFrom   []string   `yaml:"inherits_from,omitempty" json:"inherits_from,omitempty"`     // Predecessor goal IDs for Marvel timeline DAG
	TimelineBranch string     `yaml:"timeline_branch,omitempty" json:"timeline_branch,omitempty"` // Timeline lane / branch name (e.g. "main", "timeline-ui")
	Era            string     `yaml:"era,omitempty" json:"era,omitempty"`                         // Optional phase / era grouping (e.g. "Phase 1")
	OwnerAgent     string     `yaml:"owner_agent,omitempty" json:"owner_agent,omitempty"`
	ArchNodes      []string   `yaml:"arch_nodes,omitempty" json:"arch_nodes,omitempty"` // Linked Mermaid architecture node IDs
	Tags           []string   `yaml:"tags,omitempty" json:"tags,omitempty"`
	CreatedBy      string     `yaml:"created_by,omitempty" json:"created_by,omitempty"`
	CreatedAt      time.Time  `yaml:"created_at,omitempty" json:"created_at"`
	UpdatedAt      time.Time  `yaml:"updated_at,omitempty" json:"updated_at"`
	TargetDate     *time.Time `yaml:"target_date,omitempty" json:"target_date,omitempty"`

	// Runtime fields
	Body           string       `yaml:"-" json:"body"`
	FilePath       string       `yaml:"-" json:"file_path"`
	Progress       GoalProgress `yaml:"-" json:"progress"`
	Depth          int          `yaml:"-" json:"depth,omitempty"`
	ChildGoalCount int          `yaml:"-" json:"child_goal_count,omitempty"`
	AncestorIDs    []string     `yaml:"-" json:"ancestor_ids,omitempty"`
}

// GoalProgress aggregates completion statistics across tasks in a sub-goal.
type GoalProgress struct {
	Total       int                `json:"total"`
	Completed   int                `json:"completed"`
	InProgress  int                `json:"in_progress"`
	Assigned    int                `json:"assigned"`
	Unassigned  int                `json:"unassigned"`
	Stalled     int                `json:"stalled"`
	Percent     float64            `json:"percent"`
	ByStatus    map[TaskStatus]int `json:"by_status"`
}

// CodeFileRef links a task to a code file (and optional line range) within project scope.
type CodeFileRef struct {
	Path   string `yaml:"path" json:"path"`
	Lines  string `yaml:"lines,omitempty" json:"lines,omitempty"`
	Symbol string `yaml:"symbol,omitempty" json:"symbol,omitempty"`
	Exists *bool  `yaml:"-" json:"exists,omitempty"`
}

// GitCommitInfo holds enriched Git metadata for a linked commit hash.
type GitCommitInfo struct {
	Hash         string    `json:"hash"`
	ShortHash    string    `json:"short_hash"`
	Subject      string    `json:"subject"`
	Author       string    `json:"author"`
	Date         time.Time `json:"date"`
	FilesChanged []string  `json:"files_changed,omitempty"`
	Valid        bool      `json:"valid"`
}

// Task represents a unit of work stored in tasks/<id>.md.
type Task struct {
	ID             string        `yaml:"id" json:"id"`
	GoalID         string        `yaml:"goal_id" json:"goal_id"`
	ParentTask     string        `yaml:"parent_task,omitempty" json:"parent_task,omitempty"` // Optional parent task ID for multi-level task branching
	Title          string        `yaml:"title" json:"title"`
	Status         TaskStatus    `yaml:"status" json:"status"`
	Priority       string        `yaml:"priority,omitempty" json:"priority,omitempty"` // P0 | P1 | P2 | P3
	Assignee       string        `yaml:"assignee,omitempty" json:"assignee,omitempty"`
	AssignedBy     string        `yaml:"assigned_by,omitempty" json:"assigned_by,omitempty"` // Who assigned this task ("user", "<orchestrator-agent>", or same as claimed_by for self-claim)
	ClaimedBy      string        `yaml:"claimed_by,omitempty" json:"claimed_by,omitempty"`
	ClaimedAt      *time.Time    `yaml:"claimed_at,omitempty" json:"claimed_at,omitempty"`
	LeaseExpiresAt *time.Time    `yaml:"lease_expires_at,omitempty" json:"lease_expires_at,omitempty"`
	DependsOn      []string      `yaml:"depends_on,omitempty" json:"depends_on,omitempty"`
	CodeFiles      []CodeFileRef `yaml:"code_files,omitempty" json:"code_files,omitempty"`
	GitCommits     []string      `yaml:"git_commits,omitempty" json:"git_commits,omitempty"`
	ArchNodes      []string      `yaml:"arch_nodes,omitempty" json:"arch_nodes,omitempty"` // Linked Mermaid architecture node IDs
	Tags           []string      `yaml:"tags,omitempty" json:"tags,omitempty"`
	CreatedBy      string        `yaml:"created_by,omitempty" json:"created_by,omitempty"`
	CreatedAt      time.Time     `yaml:"created_at,omitempty" json:"created_at"`
	AssignedAt     *time.Time    `yaml:"assigned_at,omitempty" json:"assigned_at,omitempty"`
	StartedAt      *time.Time    `yaml:"started_at,omitempty" json:"started_at,omitempty"`
	LastActivityAt time.Time     `yaml:"last_activity_at,omitempty" json:"last_activity_at"`
	CompletedAt    *time.Time    `yaml:"completed_at,omitempty" json:"completed_at,omitempty"`
	Revision       int           `yaml:"revision,omitempty" json:"revision"`

	// Runtime computed / enriched fields (never written to YAML frontmatter)
	Body                string          `yaml:"-" json:"body"`
	FilePath            string          `yaml:"-" json:"file_path"`
	EffectiveStatus     TaskStatus      `yaml:"-" json:"effective_status"`
	StatusLabelZH       string          `yaml:"-" json:"status_label_zh"`
	StatusLabelEN       string          `yaml:"-" json:"status_label_en"`
	IsAutoStalled       bool            `yaml:"-" json:"is_auto_stalled"`
	StalledHours        float64         `yaml:"-" json:"stalled_hours,omitempty"`
	EnrichedCommits     []GitCommitInfo `yaml:"-" json:"enriched_commits,omitempty"`
	GoalTitle           string          `yaml:"-" json:"goal_title,omitempty"`
	ParentTaskTitle     string          `yaml:"-" json:"parent_task_title,omitempty"`
	Depth               int             `yaml:"-" json:"depth,omitempty"`
	SubtaskCount        int             `yaml:"-" json:"subtask_count,omitempty"`
	SubtaskProgress     *GoalProgress   `yaml:"-" json:"subtask_progress,omitempty"`
	ClaimSource         string          `yaml:"-" json:"claim_source,omitempty"` // "self" | "assigned" | ""
}

// CommKind categorizes inter-agent communication files in comms/.
type CommKind string

const (
	CommHandoff      CommKind = "handoff"
	CommQuestion     CommKind = "question"
	CommUpdate       CommKind = "update"
	CommClaimRequest CommKind = "claim_request"
	CommClaimAck     CommKind = "claim_ack"
	CommReview       CommKind = "review"
	CommBlocker      CommKind = "blocker"
)

// CommMessage represents a file-based message exchanged between agents (or user and agent).
type CommMessage struct {
	ID        string    `yaml:"id" json:"id"`
	TaskID    string    `yaml:"task_id,omitempty" json:"task_id,omitempty"`
	GoalID    string    `yaml:"goal_id,omitempty" json:"goal_id,omitempty"`
	FromAgent string    `yaml:"from_agent" json:"from_agent"`
	ToAgent   string    `yaml:"to_agent" json:"to_agent"` // "*" for broadcast
	Kind      CommKind  `yaml:"kind" json:"kind"`
	CreatedAt time.Time `yaml:"created_at" json:"created_at"`
	ReadBy    []string  `yaml:"read_by,omitempty" json:"read_by,omitempty"`

	Body     string `yaml:"-" json:"body"`
	FilePath string `yaml:"-" json:"file_path"`
}

// DispatchRecord tracks an auto-claim trigger execution (command/webhook/sse).
type DispatchRecord struct {
	ID         string    `json:"id"`
	TaskID     string    `json:"task_id"`
	AgentID    string    `json:"agent_id"`
	Method     string    `json:"method"` // "command" | "webhook" | "sse_only"
	Status     string    `json:"status"` // "queued" | "triggered" | "succeeded" | "failed"
	Output     string    `json:"output,omitempty"`
	Error      string    `json:"error,omitempty"`
	TriggeredAt time.Time `json:"triggered_at"`
	FinishedAt  *time.Time `json:"finished_at,omitempty"`
}

// ValidationIssue represents a schema or reference error found in project files.
type ValidationIssue struct {
	Severity string `json:"severity"` // "error" | "warning"
	File     string `json:"file"`
	Field    string `json:"field,omitempty"`
	Message  string `json:"message"`
	Hint     string `json:"hint,omitempty"`
}

// ArchNodeBinding defines optional explicit bindings in an architecture markdown file's frontmatter.
type ArchNodeBinding struct {
	Label string   `yaml:"label,omitempty" json:"label,omitempty"`
	Goals []string `yaml:"goals,omitempty" json:"goals,omitempty"`
	Tasks []string `yaml:"tasks,omitempty" json:"tasks,omitempty"`
}

// ArchNodeState is the live progress-resolved state of a single Mermaid node in an architecture diagram.
type ArchNodeState struct {
	NodeID   string       `json:"node_id"`
	Label    string       `json:"label,omitempty"`
	Status   TaskStatus   `json:"status"` // "completed" | "in_progress" | "assigned" | "stalled" | "unassigned"
	Progress GoalProgress `json:"progress"`
	GoalIDs  []string     `json:"goal_ids,omitempty"`
	TaskIDs  []string     `json:"task_ids,omitempty"`
}

// ArchSummary summarizes live development progress across all bound architecture nodes.
type ArchSummary struct {
	TotalNodes      int     `json:"total_nodes"`
	CompletedNodes  int     `json:"completed_nodes"`
	InProgressNodes int     `json:"in_progress_nodes"`
	AssignedNodes   int     `json:"assigned_nodes"`
	StalledNodes    int     `json:"stalled_nodes"`
	UnassignedNodes int     `json:"unassigned_nodes"`
	Percent         float64 `json:"percent"`
}

// ArchitectureDoc represents a Mermaid architecture diagram stored in .pboard/architecture.md or .pboard/architectures/*.md.
type ArchitectureDoc struct {
	ID        string                     `yaml:"id" json:"id"`
	Title     string                     `yaml:"title" json:"title"`
	Order     int                        `yaml:"order,omitempty" json:"order,omitempty"`
	Nodes     map[string]ArchNodeBinding `yaml:"nodes,omitempty" json:"nodes,omitempty"`
	UpdatedAt time.Time                  `yaml:"updated_at,omitempty" json:"updated_at,omitempty"`

	// Runtime resolved fields
	Body        string                   `yaml:"-" json:"body"`
	Mermaid     string                   `yaml:"-" json:"mermaid"`
	FilePath    string                   `yaml:"-" json:"file_path"`
	NodeStates  map[string]ArchNodeState `yaml:"-" json:"node_states"`
	Summary     ArchSummary              `yaml:"-" json:"summary"`
}

// BoardSnapshot is the immutable in-memory read model served by HTTP/SSE/MCP.
type BoardSnapshot struct {
	Version          int64             `json:"version"`
	LoadedAt         time.Time         `json:"loaded_at"`
	Project          ProjectIndex      `json:"project"`
	Goals            []Goal            `json:"goals"`
	Tasks            []Task            `json:"tasks"`
	Comms            []CommMessage     `json:"comms"`
	Architectures    []ArchitectureDoc `json:"architectures"`
	Summary          BoardSummary      `json:"summary"`
	StatusCatalog    []StatusMeta      `json:"status_catalog"`
	ValidationIssues []ValidationIssue `json:"validation_issues,omitempty"`
}

// BoardSummary holds top-level KPI rollups for the overall project.
type BoardSummary struct {
	TotalGoals     int                `json:"total_goals"`
	CompletedGoals int                `json:"completed_goals"`
	TotalTasks     int                `json:"total_tasks"`
	CompletedTasks int                `json:"completed_tasks"`
	StalledTasks   int                `json:"stalled_tasks"`
	Percent        float64            `json:"percent"`
	ByStatus       map[TaskStatus]int `json:"by_status"`
	ByAgent        map[string]int     `json:"by_agent"`
}

// KanbanColumn represents one status column in Kanban view.
type KanbanColumn struct {
	Status  StatusMeta `json:"status"`
	Count   int        `json:"count"`
	Tasks   []Task     `json:"tasks"`
}

// KanbanView is the pre-grouped payload for rendering Kanban boards.
type KanbanView struct {
	Version int64          `json:"version"`
	Project ProjectIndex   `json:"project"`
	Summary BoardSummary   `json:"summary"`
	Columns []KanbanColumn `json:"columns"`
}

// Swimlane represents a horizontal lane grouped by goal, agent, or priority.
type Swimlane struct {
	ID       string                   `json:"id"`
	Title    string                   `json:"title"`
	Subtitle string                   `json:"subtitle,omitempty"`
	Meta     map[string]any           `json:"meta,omitempty"`
	Progress *GoalProgress            `json:"progress,omitempty"`
	Columns  map[TaskStatus][]Task    `json:"columns"`
	Total    int                      `json:"total"`
}

// SwimlaneView is the pre-grouped payload for rendering Swimlane boards.
type SwimlaneView struct {
	Version       int64        `json:"version"`
	GroupBy       string       `json:"group_by"` // "goal" | "agent" | "priority"
	StatusCatalog []StatusMeta `json:"status_catalog"`
	Lanes         []Swimlane   `json:"lanes"`
}
