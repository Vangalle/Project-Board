package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/Vangalle/Project-Board/internal/graph"
	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/protocol"
	"github.com/Vangalle/Project-Board/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// New creates an official MCP Server exposing Project-Board tools and resources to AI agents.
func New(s *store.Store) *mcp.Server {
	srv := mcp.NewServer(&mcp.Implementation{
		Name:    "project-board",
		Version: "0.1.0",
	}, nil)

	// --- Resources ---
	srv.AddResource(&mcp.Resource{
		URI:         "pboard://protocol/prompt",
		Name:        "Project-Board Agent Protocol Prompt",
		Description: "Canonical Markdown + YAML Frontmatter schema and workflow instructions for collaborating agents.",
		MIMEType:    "text/markdown",
	}, func(ctx context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		snap := s.Snapshot()
		return &mcp.ReadResourceResult{
			Contents: []*mcp.ResourceContents{
				{
					URI:      "pboard://protocol/prompt",
					MIMEType: "text/markdown",
					Text:     protocol.RenderAgentPrompt(snap.Project),
				},
			},
		}, nil
	})

	srv.AddResource(&mcp.Resource{
		URI:         "pboard://board/snapshot",
		Name:        "Live Board Snapshot",
		Description: "Real-time JSON snapshot of project goal, sub-goals, tasks, comms, and progress.",
		MIMEType:    "application/json",
	}, func(ctx context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		b, err := json.MarshalIndent(s.Snapshot(), "", "  ")
		if err != nil {
			return nil, err
		}
		return &mcp.ReadResourceResult{
			Contents: []*mcp.ResourceContents{
				{
					URI:      "pboard://board/snapshot",
					MIMEType: "application/json",
					Text:     string(b),
				},
			},
		}, nil
	})

	// --- Tools ---

	type getBoardInput struct {
		GoalID  string `json:"goal_id,omitempty" jsonschema:"Optional sub-goal ID filter"`
		AgentID string `json:"agent_id,omitempty" jsonschema:"Optional assignee agent ID filter"`
		Query   string `json:"query,omitempty" jsonschema:"Optional search text filter"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "get_board",
		Description: "Get overall project goal, summary KPIs, and Kanban columns grouped by the 5 progress tags (unassigned, assigned, in_progress, stalled, completed).",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in getBoardInput) (*mcp.CallToolResult, model.KanbanView, error) {
		return nil, s.KanbanView(in.GoalID, in.AgentID, in.Query), nil
	})

	type emptyInput struct{}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "get_timeline",
		Description: "Get the Marvel-style branching/merging sub-goal timeline DAG and task completion progress.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, _ emptyInput) (*mcp.CallToolResult, graph.TimelineGraph, error) {
		return nil, graph.BuildTimeline(s.Snapshot()), nil
	})

	mcp.AddTool(srv, &mcp.Tool{
		Name:        "get_tree",
		Description: "Get the multi-level hierarchical tree graph: Project -> Goals -> Sub-Goals -> Tasks -> Sub-Tasks with roll-up completion percentages.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, _ emptyInput) (*mcp.CallToolResult, any, error) {
		return nil, graph.BuildTree(s.Snapshot()), nil
	})

	type listPendingInput struct {
		AgentID           string `json:"agent_id" jsonschema:"Your agent ID"`
		IncludeUnassigned bool   `json:"include_unassigned,omitempty" jsonschema:"Also include unassigned tasks available to claim"`
	}
	type listPendingOutput struct {
		AgentID         string       `json:"agent_id"`
		AssignedToAgent []model.Task `json:"assigned_to_agent"`
		Unassigned      []model.Task `json:"unassigned,omitempty"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "list_pending_tasks",
		Description: "List tasks assigned to your agent waiting for auto-claim (status=assigned), and optionally unassigned tasks ready to pick up.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in listPendingInput) (*mcp.CallToolResult, listPendingOutput, error) {
		out := listPendingOutput{
			AgentID:         in.AgentID,
			AssignedToAgent: s.PendingForAgent(in.AgentID),
		}
		if out.AssignedToAgent == nil {
			out.AssignedToAgent = []model.Task{}
		}
		if in.IncludeUnassigned {
			snap := s.Snapshot()
			for _, t := range snap.Tasks {
				if t.EffectiveStatus == model.StatusUnassigned {
					out.Unassigned = append(out.Unassigned, t)
				}
			}
		}
		return nil, out, nil
	})

	type createGoalInput struct {
		ID             string   `json:"id,omitempty" jsonschema:"Optional goal ID (auto-generated as G-xxx if omitted)"`
		Title          string   `json:"title" jsonschema:"Sub-goal title"`
		ParentGoal     string   `json:"parent_goal,omitempty" jsonschema:"Optional parent goal ID for hierarchical tree view"`
		InheritsFrom   []string `json:"inherits_from,omitempty" jsonschema:"Predecessor goal IDs for Marvel timeline inheritance/merge"`
		TimelineBranch string   `json:"timeline_branch,omitempty" jsonschema:"Timeline branch lane name (default: main)"`
		Era            string   `json:"era,omitempty" jsonschema:"Optional phase or era label"`
		OwnerAgent     string   `json:"owner_agent,omitempty" jsonschema:"Responsible agent ID"`
		ArchNodes      []string `json:"arch_nodes,omitempty" jsonschema:"Optional Mermaid architecture node IDs bound to this goal"`
		CreatedBy      string   `json:"created_by,omitempty" jsonschema:"Creator agent ID"`
		Body           string   `json:"body,omitempty" jsonschema:"Markdown description of the sub-goal"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "create_goal",
		Description: "Autonomously create a new sub-goal markdown file under goals/. Set parent_goal to branch nested sub-goals (G -> G -> ...) and arch_nodes to link Mermaid architecture nodes.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in createGoalInput) (*mcp.CallToolResult, model.Goal, error) {
		g, err := s.CreateGoal(store.CreateGoalInput{
			ID:             in.ID,
			Title:          in.Title,
			ParentGoal:     in.ParentGoal,
			InheritsFrom:   in.InheritsFrom,
			TimelineBranch: in.TimelineBranch,
			Era:            in.Era,
			OwnerAgent:     in.OwnerAgent,
			ArchNodes:      in.ArchNodes,
			CreatedBy:      in.CreatedBy,
			Body:           in.Body,
		})
		return nil, g, err
	})

	type updateGoalInput struct {
		GoalID         string    `json:"goal_id" jsonschema:"Goal ID to update (e.g. G-002)"`
		Title          *string   `json:"title,omitempty" jsonschema:"Optional new title"`
		Status         *string   `json:"status,omitempty" jsonschema:"Optional new status: planned, active, completed, archived"`
		ParentGoal     *string   `json:"parent_goal,omitempty" jsonschema:"Optional new parent goal ID (empty string moves to project root)"`
		InheritsFrom   *[]string `json:"inherits_from,omitempty" jsonschema:"Optional replacement predecessor goal IDs for Marvel timeline"`
		TimelineBranch *string   `json:"timeline_branch,omitempty" jsonschema:"Optional timeline branch name"`
		Era            *string   `json:"era,omitempty" jsonschema:"Optional era label"`
		OwnerAgent     *string   `json:"owner_agent,omitempty" jsonschema:"Optional owner agent ID"`
		ArchNodes      *[]string `json:"arch_nodes,omitempty" jsonschema:"Optional replacement Mermaid architecture node IDs bound to this goal"`
		Body           *string   `json:"body,omitempty" jsonschema:"Optional replacement markdown body"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "update_goal",
		Description: "Update an existing sub-goal's metadata, parent_goal hierarchy, inherits_from timeline links, arch_nodes bindings, status, or description.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in updateGoalInput) (*mcp.CallToolResult, model.Goal, error) {
		patch := store.GoalPatch{
			Title:          in.Title,
			ParentGoal:     in.ParentGoal,
			InheritsFrom:   in.InheritsFrom,
			TimelineBranch: in.TimelineBranch,
			Era:            in.Era,
			OwnerAgent:     in.OwnerAgent,
			ArchNodes:      in.ArchNodes,
			Body:           in.Body,
		}
		if in.Status != nil {
			st := model.GoalStatus(*in.Status)
			patch.Status = &st
		}
		g, err := s.UpdateGoal(in.GoalID, patch)
		return nil, g, err
	})

	type createTaskInput struct {
		ID           string              `json:"id,omitempty" jsonschema:"Optional task ID (auto-generated as T-xxx if omitted)"`
		GoalID       string              `json:"goal_id,omitempty" jsonschema:"Parent sub-goal ID (e.g. G-001; auto-inherited if parent_task is provided)"`
		ParentTask   string              `json:"parent_task,omitempty" jsonschema:"Optional parent task ID to create a multi-level sub-task (T -> T -> ...)"`
		Title        string              `json:"title" jsonschema:"Task title"`
		Priority     string              `json:"priority,omitempty" jsonschema:"Priority: P0, P1, P2, or P3"`
		Assignee     string              `json:"assignee,omitempty" jsonschema:"Optional target agent ID"`
		CreatedBy    string              `json:"created_by,omitempty" jsonschema:"Your agent ID"`
		AutoClaim    bool                `json:"auto_claim,omitempty" jsonschema:"Set true to atomically create and claim the task into in_progress"`
		LeaseMinutes int                 `json:"lease_minutes,omitempty" jsonschema:"Optional claim lease duration in minutes"`
		DependsOn    []string            `json:"depends_on,omitempty" jsonschema:"Optional prerequisite task IDs"`
		CodeFiles    []model.CodeFileRef `json:"code_files,omitempty" jsonschema:"Optional linked code files"`
		ArchNodes    []string            `json:"arch_nodes,omitempty" jsonschema:"Optional Mermaid architecture node IDs bound to this task"`
		Tags         []string            `json:"tags,omitempty" jsonschema:"Optional tags"`
		Body         string              `json:"body,omitempty" jsonschema:"Markdown task description and acceptance criteria"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "create_task",
		Description: "Create a new task markdown file under tasks/. Set parent_task to nest sub-tasks, arch_nodes to link Mermaid architecture nodes, and auto_claim=true to create and claim atomically.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in createTaskInput) (*mcp.CallToolResult, model.Task, error) {
		t, err := s.CreateTask(store.CreateTaskInput{
			ID:           in.ID,
			GoalID:       in.GoalID,
			ParentTask:   in.ParentTask,
			Title:        in.Title,
			Priority:     in.Priority,
			Assignee:     in.Assignee,
			CreatedBy:    in.CreatedBy,
			AutoClaim:    in.AutoClaim,
			LeaseMinutes: in.LeaseMinutes,
			DependsOn:    in.DependsOn,
			CodeFiles:    in.CodeFiles,
			ArchNodes:    in.ArchNodes,
			Tags:         in.Tags,
			Body:         in.Body,
		})
		return nil, t, err
	})

	type claimTaskInput struct {
		TaskID       string `json:"task_id" jsonschema:"Task ID to claim (e.g. T-001)"`
		AgentID      string `json:"agent_id" jsonschema:"Your agent ID"`
		LeaseMinutes int    `json:"lease_minutes,omitempty" jsonschema:"Optional claim lease duration in minutes"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "claim_task",
		Description: "Atomically claim an assigned or unassigned task and transition it to in_progress (任务中).",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in claimTaskInput) (*mcp.CallToolResult, model.Task, error) {
		t, err := s.ClaimTask(in.TaskID, in.AgentID, in.LeaseMinutes)
		return nil, t, err
	})

	type assignTaskInput struct {
		TaskID  string `json:"task_id" jsonschema:"Task ID to assign"`
		AgentID string `json:"agent_id" jsonschema:"Target agent ID (empty string unassigns)"`
		Actor   string `json:"actor,omitempty" jsonschema:"Who is assigning the task"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "assign_task",
		Description: "Assign a task to an agent, write a claim_request comm file, and notify the agent to auto-claim.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in assignTaskInput) (*mcp.CallToolResult, model.Task, error) {
		t, err := s.AssignTask(in.TaskID, in.AgentID, in.Actor)
		return nil, t, err
	})

	type updateTaskInput struct {
		TaskID        string              `json:"task_id" jsonschema:"Task ID to update"`
		Actor         string              `json:"actor,omitempty" jsonschema:"Your agent ID"`
		GoalID        *string             `json:"goal_id,omitempty" jsonschema:"Optional new goal ID"`
		ParentTask    *string             `json:"parent_task,omitempty" jsonschema:"Optional new parent task ID (empty string detaches to goal root)"`
		Status        string              `json:"status,omitempty" jsonschema:"Optional new status: unassigned, assigned, in_progress, stalled, completed"`
		Priority      string              `json:"priority,omitempty" jsonschema:"Optional new priority"`
		ProgressNote  string              `json:"progress_note,omitempty" jsonschema:"Timestamped progress note appended to the task log (refreshes activity clock)"`
		AddCodeFiles  []model.CodeFileRef `json:"add_code_files,omitempty" jsonschema:"Code files to link to this task"`
		AddGitCommits []string            `json:"add_git_commits,omitempty" jsonschema:"Git commit hashes to link to this task"`
		ArchNodes     *[]string           `json:"arch_nodes,omitempty" jsonschema:"Optional replacement Mermaid architecture node IDs bound to this task"`
		Body          string              `json:"body,omitempty" jsonschema:"Optional replacement markdown body"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "update_task",
		Description: "Update task progress, hierarchy (goal_id/parent_task), arch_nodes bindings, link code files and git commits, and refresh last_activity_at to prevent auto-stalling.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in updateTaskInput) (*mcp.CallToolResult, model.Task, error) {
		patch := store.TaskPatch{
			Actor:         in.Actor,
			GoalID:        in.GoalID,
			ParentTask:    in.ParentTask,
			ProgressNote:  in.ProgressNote,
			AddCodeFiles:  in.AddCodeFiles,
			AddGitCommits: in.AddGitCommits,
			ArchNodes:     in.ArchNodes,
		}
		if in.Status != "" {
			st := model.TaskStatus(in.Status)
			patch.Status = &st
		}
		if in.Priority != "" {
			p := in.Priority
			patch.Priority = &p
		}
		if in.Body != "" {
			b := in.Body
			patch.Body = &b
		}
		t, err := s.UpdateTask(in.TaskID, patch)
		return nil, t, err
	})

	type completeTaskInput struct {
		TaskID    string              `json:"task_id" jsonschema:"Task ID to complete"`
		AgentID   string              `json:"agent_id" jsonschema:"Your agent ID"`
		Summary   string              `json:"summary,omitempty" jsonschema:"Completion summary"`
		Commits   []string            `json:"git_commits,omitempty" jsonschema:"Associated git commit hashes"`
		CodeFiles []model.CodeFileRef `json:"code_files,omitempty" jsonschema:"Associated code files"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "complete_task",
		Description: "Mark a task completed (已完成), attach git commits & code files, and broadcast completion in comms/.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in completeTaskInput) (*mcp.CallToolResult, model.Task, error) {
		t, err := s.CompleteTask(in.TaskID, in.AgentID, in.Summary, in.Commits, in.CodeFiles)
		return nil, t, err
	})

	type releaseTaskInput struct {
		TaskID  string `json:"task_id" jsonschema:"Task ID to release"`
		AgentID string `json:"agent_id" jsonschema:"Your agent ID"`
		Reason  string `json:"reason,omitempty" jsonschema:"Reason for releasing the task"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "release_task",
		Description: "Release your claim on a task so another agent can claim it.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in releaseTaskInput) (*mcp.CallToolResult, model.Task, error) {
		t, err := s.ReleaseTask(in.TaskID, in.AgentID, in.Reason)
		return nil, t, err
	})

	type postCommInput struct {
		TaskID    string `json:"task_id,omitempty" jsonschema:"Related task ID"`
		GoalID    string `json:"goal_id,omitempty" jsonschema:"Related goal ID"`
		FromAgent string `json:"from_agent" jsonschema:"Sender agent ID"`
		ToAgent   string `json:"to_agent" jsonschema:"Recipient agent ID or '*' for broadcast"`
		Kind      string `json:"kind,omitempty" jsonschema:"Message kind: handoff, question, update, review, blocker"`
		Body      string `json:"body" jsonschema:"Markdown message body"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "post_comm",
		Description: "Write a file-based inter-agent message under comms/ for handoffs, questions, blockers, or reviews.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in postCommInput) (*mcp.CallToolResult, model.CommMessage, error) {
		msg, err := s.PostComm(store.PostCommInput{
			TaskID:    in.TaskID,
			GoalID:    in.GoalID,
			FromAgent: in.FromAgent,
			ToAgent:   in.ToAgent,
			Kind:      model.CommKind(in.Kind),
			Body:      in.Body,
		})
		return nil, msg, err
	})

	type listCommsInput struct {
		ToAgent  string `json:"to_agent,omitempty" jsonschema:"Filter messages addressed to this agent (also includes '*' broadcasts)"`
		TaskID   string `json:"task_id,omitempty" jsonschema:"Filter messages for a specific task"`
		UnreadBy string `json:"unread_by,omitempty" jsonschema:"Only return messages not yet read by this agent ID"`
	}
	type listCommsOutput struct {
		Count int                 `json:"count"`
		Comms []model.CommMessage `json:"comms"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "list_comms",
		Description: "Read file-based inter-agent messages from comms/.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in listCommsInput) (*mcp.CallToolResult, listCommsOutput, error) {
		snap := s.Snapshot()
		var out []model.CommMessage
		for _, c := range snap.Comms {
			if in.TaskID != "" && c.TaskID != in.TaskID {
				continue
			}
			if in.ToAgent != "" && c.ToAgent != in.ToAgent && c.ToAgent != "*" {
				continue
			}
			if in.UnreadBy != "" {
				read := false
				for _, r := range c.ReadBy {
					if r == in.UnreadBy {
						read = true
						break
					}
				}
				if read {
					continue
				}
			}
			out = append(out, c)
		}
		if out == nil {
			out = []model.CommMessage{}
		}
		return nil, listCommsOutput{Count: len(out), Comms: out}, nil
	})

	type markReadInput struct {
		CommID  string `json:"comm_id" jsonschema:"Comm message ID"`
		AgentID string `json:"agent_id" jsonschema:"Your agent ID"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "mark_comm_read",
		Description: "Mark a comm message as read by your agent.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in markReadInput) (*mcp.CallToolResult, model.CommMessage, error) {
		msg, err := s.MarkCommRead(in.CommID, in.AgentID)
		return nil, msg, err
	})

	type validateOutput struct {
		Valid  bool                    `json:"valid"`
		Issues []model.ValidationIssue `json:"issues"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "validate_board",
		Description: "Validate all markdown files in the project board against the canonical YAML Frontmatter protocol.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, _ emptyInput) (*mcp.CallToolResult, validateOutput, error) {
		snap, err := s.Reload()
		if err != nil {
			return nil, validateOutput{}, fmt.Errorf("reload failed: %w", err)
		}
		valid := true
		for _, iss := range snap.ValidationIssues {
			if iss.Severity == "error" {
				valid = false
				break
			}
		}
		return nil, validateOutput{Valid: valid, Issues: snap.ValidationIssues}, nil
	})

	type architecturesOutput struct {
		Architectures []model.ArchitectureDoc `json:"architectures"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "get_architectures",
		Description: "Get all Mermaid architecture design documents (.pboard/architecture.md & architectures/*.md) with live progress status per architecture node.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, _ emptyInput) (*mcp.CallToolResult, architecturesOutput, error) {
		archs := s.Snapshot().Architectures
		if archs == nil {
			archs = []model.ArchitectureDoc{}
		}
		return nil, architecturesOutput{Architectures: archs}, nil
	})

	type saveArchInput struct {
		ID      string                           `json:"id,omitempty" jsonschema:"Optional diagram ID (defaults to 'architecture')"`
		Title   string                           `json:"title" jsonschema:"Architecture diagram title"`
		Mermaid string                           `json:"mermaid,omitempty" jsonschema:"Mermaid diagram source code"`
		Body    string                           `json:"body,omitempty" jsonschema:"Full Markdown body containing a fenced mermaid code block"`
		Nodes   map[string]model.ArchNodeBinding `json:"nodes,omitempty" jsonschema:"Optional node_id -> {label, goals, tasks} bindings"`
	}
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "save_architecture",
		Description: "Create or update a Mermaid architecture document (.pboard/architecture.md or .pboard/architectures/<id>.md) and its node-to-goal/task bindings.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, in saveArchInput) (*mcp.CallToolResult, model.ArchitectureDoc, error) {
		doc, err := s.SaveArchitecture(store.SaveArchitectureInput{
			ID:      in.ID,
			Title:   in.Title,
			Mermaid: in.Mermaid,
			Body:    in.Body,
			Nodes:   in.Nodes,
		})
		return nil, doc, err
	})

	return srv
}

// ServeStdio runs the MCP server over stdin/stdout until ctx cancels or EOF.
func ServeStdio(ctx context.Context, s *store.Store) error {
	srv := New(s)
	return srv.Run(ctx, &mcp.StdioTransport{})
}

// NewHTTPHandler mounts the MCP server over Streamable HTTP (e.g. at /mcp).
func NewHTTPHandler(s *store.Store) http.Handler {
	srv := New(s)
	return mcp.NewStreamableHTTPHandler(func(_ *http.Request) *mcp.Server {
		return srv
	}, nil)
}
