package cli

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/Vangalle/Project-Board/internal/mcpserver"
	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/protocol"
	"github.com/Vangalle/Project-Board/internal/server"
	"github.com/Vangalle/Project-Board/internal/store"
	"github.com/spf13/cobra"
)

var (
	flagIndex string
	flagJSON  bool
)

// Execute runs the pboard CLI.
func Execute() error {
	root := newRootCmd()
	return root.Execute()
}

func newRootCmd() *cobra.Command {
	root := &cobra.Command{
		Use:   "pboard",
		Short: "Project-Board — High-performance file-based project manager for AI Agents",
		Long:  "Project-Board manages project goals, sub-goals, tasks, Kanban/Swimlanes, Tree & Marvel Timeline graphs, and inter-agent file comms with real-time SSE and MCP.",
	}
	root.PersistentFlags().StringVarP(&flagIndex, "index", "i", "", "Path to index file or project directory (default: current directory)")
	root.PersistentFlags().BoolVar(&flagJSON, "json", false, "Output structured JSON")

	root.AddCommand(
		newInitCmd(),
		newServeCmd(),
		newMCPCmd(),
		newBoardCmd(),
		newGoalCmd(),
		newTaskCmd(),
		newCommCmd(),
		newWatchCmd(),
		newValidateCmd(),
		newPromptCmd(),
	)
	return root
}

func openStore() (*store.Store, error) {
	return store.Open(flagIndex)
}

func printOutput(v any, textFn func()) {
	if flagJSON {
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		_ = enc.Encode(v)
		return
	}
	textFn()
}

func newInitCmd() *cobra.Command {
	var dir, title, indexName, boardDir string
	var withSample bool

	cmd := &cobra.Command{
		Use:   "init",
		Short: "Initialize a new Project-Board index and .pboard directory",
		RunE: func(cmd *cobra.Command, args []string) error {
			path, err := store.InitProject(store.InitOptions{
				Dir:        dir,
				IndexFile:  indexName,
				BoardDir:   boardDir,
				Title:      title,
				WithSample: withSample,
			})
			if err != nil {
				return err
			}
			printOutput(map[string]any{"index_file": path, "sample": withSample}, func() {
				fmt.Printf("Initialized Project-Board at %s\n", path)
				if withSample {
					fmt.Println("Sample goals (with Marvel timeline branching/merging), tasks (all 5 status tags), and comms created.")
				}
			})
			return nil
		},
	}
	cmd.Flags().StringVar(&dir, "dir", ".", "Target project directory")
	cmd.Flags().StringVar(&title, "title", "", "Project title")
	cmd.Flags().StringVar(&indexName, "index-name", "project-board.index.md", "Index file name")
	cmd.Flags().StringVar(&boardDir, "board-dir", ".pboard", "Board data directory relative to index file")
	cmd.Flags().BoolVar(&withSample, "sample", false, "Seed sample goals, tasks, and comms")
	return cmd
}

func newServeCmd() *cobra.Command {
	var addr, uiDir, apiURL string
	var stalledCheckSec int

	cmd := &cobra.Command{
		Use:   "serve",
		Short: "Start the high-performance HTTP REST, SSE, and Streamable HTTP MCP server",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			srv := server.New(st, server.Config{
				Addr:   addr,
				UIDir:  uiDir,
				APIURL: apiURL,
			})

			ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
			defer stop()

			watcher := store.NewWatcher(st, 60*time.Millisecond, time.Duration(stalledCheckSec)*time.Second)
			go func() {
				if err := watcher.Run(ctx); err != nil {
					log.Printf("[watcher] stopped with error: %v", err)
				}
			}()

			httpSrv := &http.Server{
				Addr:              addr,
				Handler:           srv.Handler(),
				ReadHeaderTimeout: 10 * time.Second,
			}

			go func() {
				<-ctx.Done()
				shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				_ = httpSrv.Shutdown(shutCtx)
			}()

			snap := st.Snapshot()
			log.Printf("Project-Board serving %q (%s)", snap.Project.Title, snap.Project.IndexFilePath)
			log.Printf("  Project scope : %s", snap.Project.ResolvedScope)
			log.Printf("  REST API      : http://127.0.0.1%s/api/v1/board", normalizeLogAddr(addr))
			log.Printf("  SSE Events    : http://127.0.0.1%s/api/v1/events", normalizeLogAddr(addr))
			log.Printf("  MCP Endpoint  : http://127.0.0.1%s/mcp", normalizeLogAddr(addr))

			if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				return err
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&addr, "addr", ":8080", "Listen address")
	cmd.Flags().StringVar(&uiDir, "ui-dir", "", "Optional directory containing compiled Web UI assets")
	cmd.Flags().StringVar(&apiURL, "api-url", "", "External API base URL passed to agent webhooks/commands")
	cmd.Flags().IntVar(&stalledCheckSec, "stalled-check-sec", 60, "Interval in seconds to re-check 3-day auto-stalled tasks")
	return cmd
}

func newMCPCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "mcp",
		Short: "Run the official MCP server over stdio for direct AI agent integration",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
			defer stop()

			watcher := store.NewWatcher(st, 60*time.Millisecond, 60*time.Second)
			go func() {
				_ = watcher.Run(ctx)
			}()

			return mcpserver.ServeStdio(ctx, st)
		},
	}
}

func newBoardCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "board",
		Short: "Display project overview and Kanban summary",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			view := st.KanbanView("", "", "")
			printOutput(view, func() {
				fmt.Printf("Project: %s (%s)\n", view.Project.Title, view.Project.ID)
				fmt.Printf("Scope:   %s\n", view.Project.ResolvedScope)
				fmt.Printf("Progress: %d/%d tasks completed (%.1f%%) | %d stalled\n\n",
					view.Summary.CompletedTasks, view.Summary.TotalTasks, view.Summary.Percent, view.Summary.StalledTasks)
				for _, col := range view.Columns {
					fmt.Printf("[%s · %s] (%d)\n", col.Status.LabelZH, col.Status.Code, col.Count)
					for _, t := range col.Tasks {
						assignee := t.Assignee
						if assignee == "" {
							assignee = "-"
						}
						stalledTag := ""
						if t.IsAutoStalled {
							stalledTag = fmt.Sprintf(" [自动搁置 %.0fh]", t.StalledHours)
						}
						fmt.Printf("  - %-6s %-4s %-15s %s (%s)%s\n", t.ID, t.Priority, assignee, t.Title, t.GoalID, stalledTag)
					}
				}
			})
			return nil
		},
	}
}

func newGoalCmd() *cobra.Command {
	goalCmd := &cobra.Command{
		Use:   "goal",
		Short: "Manage sub-goals (分目标)",
	}

	goalCmd.AddCommand(&cobra.Command{
		Use:   "list",
		Short: "List all sub-goals",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			snap := st.Snapshot()
			printOutput(snap.Goals, func() {
				for _, g := range snap.Goals {
					inherits := "-"
					if len(g.InheritsFrom) > 0 {
						inherits = strings.Join(g.InheritsFrom, ",")
					}
					parent := "-"
					if g.ParentGoal != "" {
						parent = g.ParentGoal
					}
					fmt.Printf("%-6s [%-9s] parent=%-6s branch=%-12s inherits=%-12s %3.0f%% (%d/%d) %s\n",
						g.ID, g.Status, parent, g.TimelineBranch, inherits, g.Progress.Percent, g.Progress.Completed, g.Progress.Total, g.Title)
				}
			})
			return nil
		},
	})

	var title, id, parent, branch, era, owner, body string
	var inherits, archNodes []string
	createCmd := &cobra.Command{
		Use:   "create",
		Short: "Create a new sub-goal",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			g, err := st.CreateGoal(store.CreateGoalInput{
				ID:             id,
				Title:          title,
				ParentGoal:     parent,
				InheritsFrom:   inherits,
				TimelineBranch: branch,
				Era:            era,
				OwnerAgent:     owner,
				ArchNodes:      archNodes,
				Body:           body,
			})
			if err != nil {
				return err
			}
			printOutput(g, func() {
				fmt.Printf("Created goal %s: %s (%s)\n", g.ID, g.Title, g.FilePath)
			})
			return nil
		},
	}
	createCmd.Flags().StringVar(&id, "id", "", "Optional goal ID")
	createCmd.Flags().StringVar(&title, "title", "", "Goal title (required)")
	createCmd.Flags().StringVar(&parent, "parent", "", "Parent goal ID for tree view")
	createCmd.Flags().StringSliceVar(&inherits, "inherits", nil, "Predecessor goal IDs for Marvel timeline")
	createCmd.Flags().StringVar(&branch, "branch", "main", "Timeline branch name")
	createCmd.Flags().StringVar(&era, "era", "", "Phase / era label")
	createCmd.Flags().StringVar(&owner, "owner", "", "Owner agent ID")
	createCmd.Flags().StringSliceVar(&archNodes, "arch-nodes", nil, "Comma-separated Mermaid architecture node IDs")
	createCmd.Flags().StringVar(&body, "body", "", "Markdown description")
	_ = createCmd.MarkFlagRequired("title")

	var uTitle, uStatus, uParent, uBranch, uEra, uOwner, uBody string
	var uInherits, uArchNodes []string
	updateGoalCmd := &cobra.Command{
		Use:   "update <goal-id>",
		Short: "Update a sub-goal's hierarchy, timeline branch, or metadata",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			patch := store.GoalPatch{}
			if cmd.Flags().Changed("title") {
				patch.Title = &uTitle
			}
			if cmd.Flags().Changed("status") {
				sVal := model.GoalStatus(uStatus)
				patch.Status = &sVal
			}
			if cmd.Flags().Changed("parent") {
				patch.ParentGoal = &uParent
			}
			if cmd.Flags().Changed("inherits") {
				patch.InheritsFrom = &uInherits
			}
			if cmd.Flags().Changed("branch") {
				patch.TimelineBranch = &uBranch
			}
			if cmd.Flags().Changed("era") {
				patch.Era = &uEra
			}
			if cmd.Flags().Changed("owner") {
				patch.OwnerAgent = &uOwner
			}
			if cmd.Flags().Changed("arch-nodes") {
				patch.ArchNodes = &uArchNodes
			}
			if cmd.Flags().Changed("body") {
				patch.Body = &uBody
			}
			g, err := st.UpdateGoal(args[0], patch)
			if err != nil {
				return err
			}
			printOutput(g, func() {
				fmt.Printf("Updated goal %s: %s (parent=%s, branch=%s)\n", g.ID, g.Title, g.ParentGoal, g.TimelineBranch)
			})
			return nil
		},
	}
	updateGoalCmd.Flags().StringVar(&uTitle, "title", "", "New goal title")
	updateGoalCmd.Flags().StringVar(&uStatus, "status", "", "New goal status (planned|active|completed|archived)")
	updateGoalCmd.Flags().StringVar(&uParent, "parent", "", "Parent goal ID (empty string detaches to root)")
	updateGoalCmd.Flags().StringSliceVar(&uInherits, "inherits", nil, "Replacement predecessor goal IDs")
	updateGoalCmd.Flags().StringVar(&uBranch, "branch", "", "Timeline branch name")
	updateGoalCmd.Flags().StringVar(&uEra, "era", "", "Phase / era label")
	updateGoalCmd.Flags().StringVar(&uOwner, "owner", "", "Owner agent ID")
	updateGoalCmd.Flags().StringSliceVar(&uArchNodes, "arch-nodes", nil, "Replacement Mermaid architecture node IDs")
	updateGoalCmd.Flags().StringVar(&uBody, "body", "", "Replacement markdown body")

	goalCmd.AddCommand(createCmd, updateGoalCmd)
	return goalCmd
}

func newTaskCmd() *cobra.Command {
	taskCmd := &cobra.Command{
		Use:   "task",
		Short: "Manage tasks (create, assign, claim, update, complete, release)",
	}

	var listGoal, listAgent, listStatus string
	listCmd := &cobra.Command{
		Use:   "list",
		Short: "List tasks with optional filters",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			snap := st.Snapshot()
			var filtered []model.Task
			for _, t := range snap.Tasks {
				if listGoal != "" && t.GoalID != listGoal {
					continue
				}
				if listAgent != "" && t.Assignee != listAgent {
					continue
				}
				if listStatus != "" && string(t.EffectiveStatus) != listStatus {
					continue
				}
				filtered = append(filtered, t)
			}
			printOutput(filtered, func() {
				for _, t := range filtered {
					parentTag := ""
					if t.ParentTask != "" {
						parentTag = " ↳" + t.ParentTask
					}
					fmt.Printf("%-6s [%-11s / %s] %-4s %-14s %-6s %s%s\n",
						t.ID, t.EffectiveStatus, t.StatusLabelZH, t.Priority, t.Assignee, t.GoalID, t.Title, parentTag)
				}
			})
			return nil
		},
	}
	listCmd.Flags().StringVar(&listGoal, "goal", "", "Filter by goal ID")
	listCmd.Flags().StringVar(&listAgent, "agent", "", "Filter by assignee agent ID")
	listCmd.Flags().StringVar(&listStatus, "status", "", "Filter by effective status")

	var tID, tGoal, tParent, tTitle, tPriority, tAssignee, tCreatedBy, tBody string
	var tAutoClaim bool
	var tLease int
	var tTags, tFiles, tArchNodes []string
	createCmd := &cobra.Command{
		Use:   "create",
		Short: "Create a task (use --parent for sub-tasks, --auto-claim to create and claim atomically)",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			var codeFiles []model.CodeFileRef
			for _, f := range tFiles {
				codeFiles = append(codeFiles, model.CodeFileRef{Path: f})
			}
			t, err := st.CreateTask(store.CreateTaskInput{
				ID:           tID,
				GoalID:       tGoal,
				ParentTask:   tParent,
				Title:        tTitle,
				Priority:     tPriority,
				Assignee:     tAssignee,
				CreatedBy:    tCreatedBy,
				AutoClaim:    tAutoClaim,
				LeaseMinutes: tLease,
				ArchNodes:    tArchNodes,
				Tags:         tTags,
				CodeFiles:    codeFiles,
				Body:         tBody,
			})
			if err != nil {
				return err
			}
			printOutput(t, func() {
				fmt.Printf("Created task %s [%s]: %s (%s)\n", t.ID, t.StatusLabelZH, t.Title, t.FilePath)
			})
			return nil
		},
	}
	createCmd.Flags().StringVar(&tID, "id", "", "Optional task ID")
	createCmd.Flags().StringVar(&tGoal, "goal", "", "Sub-goal ID")
	createCmd.Flags().StringVar(&tParent, "parent", "", "Parent task ID for multi-level sub-tasks")
	createCmd.Flags().StringVar(&tTitle, "title", "", "Task title (required)")
	createCmd.Flags().StringVar(&tPriority, "priority", "P2", "Priority (P0-P3)")
	createCmd.Flags().StringVar(&tAssignee, "agent", "", "Assignee agent ID")
	createCmd.Flags().StringVar(&tCreatedBy, "by", "", "Creator agent ID")
	createCmd.Flags().BoolVar(&tAutoClaim, "auto-claim", false, "Atomically create and claim into in_progress")
	createCmd.Flags().IntVar(&tLease, "lease", 0, "Optional lease duration in minutes")
	createCmd.Flags().StringSliceVar(&tArchNodes, "arch-nodes", nil, "Comma-separated Mermaid architecture node IDs")
	createCmd.Flags().StringSliceVar(&tTags, "tags", nil, "Comma-separated tags")
	createCmd.Flags().StringSliceVar(&tFiles, "files", nil, "Comma-separated code file paths")
	createCmd.Flags().StringVar(&tBody, "body", "", "Markdown body")
	_ = createCmd.MarkFlagRequired("title")

	var assignAgent, assignActor string
	assignCmd := &cobra.Command{
		Use:   "assign <task-id>",
		Short: "Assign a task to an agent",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			t, err := st.AssignTask(args[0], assignAgent, assignActor)
			if err != nil {
				return err
			}
			printOutput(t, func() {
				fmt.Printf("Assigned %s to %s [%s]\n", t.ID, t.Assignee, t.StatusLabelZH)
			})
			return nil
		},
	}
	assignCmd.Flags().StringVar(&assignAgent, "agent", "", "Target agent ID (empty to unassign)")
	assignCmd.Flags().StringVar(&assignActor, "by", "user", "Actor performing assignment")

	var claimAgent string
	var claimLease int
	claimCmd := &cobra.Command{
		Use:   "claim <task-id>",
		Short: "Atomically claim a task for an agent",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			t, err := st.ClaimTask(args[0], claimAgent, claimLease)
			if err != nil {
				return err
			}
			printOutput(t, func() {
				fmt.Printf("Claimed %s by %s [%s]\n", t.ID, t.ClaimedBy, t.StatusLabelZH)
			})
			return nil
		},
	}
	claimCmd.Flags().StringVar(&claimAgent, "agent", "", "Agent ID claiming the task (required)")
	claimCmd.Flags().IntVar(&claimLease, "lease", 0, "Optional lease duration in minutes")
	_ = claimCmd.MarkFlagRequired("agent")

	var updStatus, updNote, updActor, updGoal, updParent string
	var updCommits, updFiles, updArchNodes []string
	updateCmd := &cobra.Command{
		Use:   "update <task-id>",
		Short: "Update task progress, hierarchy, code files, or git commits",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			patch := store.TaskPatch{
				ProgressNote:  updNote,
				Actor:         updActor,
				AddGitCommits: updCommits,
			}
			if updStatus != "" {
				sVal := model.TaskStatus(updStatus)
				patch.Status = &sVal
			}
			if cmd.Flags().Changed("goal") {
				patch.GoalID = &updGoal
			}
			if cmd.Flags().Changed("parent") {
				patch.ParentTask = &updParent
			}
			if cmd.Flags().Changed("arch-nodes") {
				patch.ArchNodes = &updArchNodes
			}
			for _, f := range updFiles {
				patch.AddCodeFiles = append(patch.AddCodeFiles, model.CodeFileRef{Path: f})
			}
			t, err := st.UpdateTask(args[0], patch)
			if err != nil {
				return err
			}
			printOutput(t, func() {
				fmt.Printf("Updated %s [%s]\n", t.ID, t.StatusLabelZH)
			})
			return nil
		},
	}
	updateCmd.Flags().StringVar(&updStatus, "status", "", "New status")
	updateCmd.Flags().StringVar(&updGoal, "goal", "", "New sub-goal ID")
	updateCmd.Flags().StringVar(&updParent, "parent", "", "New parent task ID (empty string detaches to goal root)")
	updateCmd.Flags().StringSliceVar(&updArchNodes, "arch-nodes", nil, "Replacement Mermaid architecture node IDs")
	updateCmd.Flags().StringVar(&updNote, "note", "", "Progress log note")
	updateCmd.Flags().StringVar(&updActor, "agent", "", "Actor agent ID")
	updateCmd.Flags().StringSliceVar(&updCommits, "commits", nil, "Git commit hashes to attach")
	updateCmd.Flags().StringSliceVar(&updFiles, "files", nil, "Code file paths to attach")

	var compAgent, compSummary string
	var compCommits, compFiles []string
	completeCmd := &cobra.Command{
		Use:   "complete <task-id>",
		Short: "Complete a task and attach commits & code files",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			var cf []model.CodeFileRef
			for _, f := range compFiles {
				cf = append(cf, model.CodeFileRef{Path: f})
			}
			t, err := st.CompleteTask(args[0], compAgent, compSummary, compCommits, cf)
			if err != nil {
				return err
			}
			printOutput(t, func() {
				fmt.Printf("Completed %s [%s]\n", t.ID, t.StatusLabelZH)
			})
			return nil
		},
	}
	completeCmd.Flags().StringVar(&compAgent, "agent", "", "Agent ID completing the task")
	completeCmd.Flags().StringVar(&compSummary, "summary", "", "Completion summary")
	completeCmd.Flags().StringSliceVar(&compCommits, "commits", nil, "Git commit hashes")
	completeCmd.Flags().StringSliceVar(&compFiles, "files", nil, "Code file paths")

	var relAgent, relReason string
	releaseCmd := &cobra.Command{
		Use:   "release <task-id>",
		Short: "Release claim on a task",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			t, err := st.ReleaseTask(args[0], relAgent, relReason)
			if err != nil {
				return err
			}
			printOutput(t, func() {
				fmt.Printf("Released %s [%s]\n", t.ID, t.StatusLabelZH)
			})
			return nil
		},
	}
	releaseCmd.Flags().StringVar(&relAgent, "agent", "", "Agent releasing the task")
	releaseCmd.Flags().StringVar(&relReason, "reason", "", "Reason")

	taskCmd.AddCommand(listCmd, createCmd, assignCmd, claimCmd, updateCmd, completeCmd, releaseCmd)
	return taskCmd
}

func newCommCmd() *cobra.Command {
	commCmd := &cobra.Command{
		Use:   "comm",
		Short: "Read and post file-based inter-agent messages (comms/)",
	}

	var toAgent, taskID string
	listCmd := &cobra.Command{
		Use:   "list",
		Short: "List inter-agent messages",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			snap := st.Snapshot()
			var out []model.CommMessage
			for _, c := range snap.Comms {
				if toAgent != "" && c.ToAgent != toAgent && c.ToAgent != "*" {
					continue
				}
				if taskID != "" && c.TaskID != taskID {
					continue
				}
				out = append(out, c)
			}
			printOutput(out, func() {
				for _, c := range out {
					fmt.Printf("[%s] %s -> %s (%s) task=%s\n  %s\n",
						c.CreatedAt.Format("2006-01-02 15:04"), c.FromAgent, c.ToAgent, c.Kind, c.TaskID, strings.ReplaceAll(c.Body, "\n", " "))
				}
			})
			return nil
		},
	}
	listCmd.Flags().StringVar(&toAgent, "to", "", "Filter by recipient agent")
	listCmd.Flags().StringVar(&taskID, "task", "", "Filter by task ID")

	var from, to, kind, cTask, cGoal, body string
	postCmd := &cobra.Command{
		Use:   "post",
		Short: "Post a message file to comms/",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			msg, err := st.PostComm(store.PostCommInput{
				TaskID:    cTask,
				GoalID:    cGoal,
				FromAgent: from,
				ToAgent:   to,
				Kind:      model.CommKind(kind),
				Body:      body,
			})
			if err != nil {
				return err
			}
			printOutput(msg, func() {
				fmt.Printf("Posted comm %s (%s)\n", msg.ID, msg.FilePath)
			})
			return nil
		},
	}
	postCmd.Flags().StringVar(&from, "from", "", "Sender agent ID (required)")
	postCmd.Flags().StringVar(&to, "to", "*", "Recipient agent ID or '*'")
	postCmd.Flags().StringVar(&kind, "kind", "update", "Message kind: handoff|question|update|review|blocker")
	postCmd.Flags().StringVar(&cTask, "task", "", "Related task ID")
	postCmd.Flags().StringVar(&cGoal, "goal", "", "Related goal ID")
	postCmd.Flags().StringVar(&body, "body", "", "Message body (required)")
	_ = postCmd.MarkFlagRequired("from")
	_ = postCmd.MarkFlagRequired("body")

	commCmd.AddCommand(listCmd, postCmd)
	return commCmd
}

func newWatchCmd() *cobra.Command {
	var agentID, serverURL, execCmd string
	var autoClaim bool
	var leaseMin int

	cmd := &cobra.Command{
		Use:   "watch",
		Short: "Listen to live SSE assignments for an agent and automatically claim tasks",
		RunE: func(cmd *cobra.Command, args []string) error {
			serverURL = strings.TrimRight(serverURL, "/")
			ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
			defer stop()

			log.Printf("[watch] Agent %q connected to %s (auto-claim=%v)", agentID, serverURL, autoClaim)

			// 1. Drain any tasks already assigned to this agent
			drainPending(ctx, serverURL, agentID, autoClaim, leaseMin, execCmd)

			// 2. Subscribe to SSE stream with automatic reconnect
			sseURL := fmt.Sprintf("%s/api/v1/events?agent=%s", serverURL, agentID)
			for {
				if ctx.Err() != nil {
					return nil
				}
				if err := streamSSE(ctx, sseURL, func(eventType, data string) {
					if eventType == string(store.EventTaskAssigned) {
						var ev struct {
							EntityID string     `json:"entity_id"`
							AgentID  string     `json:"agent_id"`
							Payload  model.Task `json:"payload"`
						}
						if err := json.Unmarshal([]byte(data), &ev); err == nil && ev.AgentID == agentID {
							handleIncomingAssignment(ctx, serverURL, agentID, ev.Payload, autoClaim, leaseMin, execCmd)
						}
					}
				}); err != nil && ctx.Err() == nil {
					log.Printf("[watch] SSE disconnected (%v), reconnecting in 2s...", err)
					select {
					case <-time.After(2 * time.Second):
					case <-ctx.Done():
						return nil
					}
				}
			}
		},
	}
	cmd.Flags().StringVar(&agentID, "agent", "", "Agent ID to watch for (required)")
	cmd.Flags().StringVar(&serverURL, "server", "http://127.0.0.1:8080", "Project-Board server URL")
	cmd.Flags().BoolVar(&autoClaim, "auto-claim", true, "Automatically call /claim when a task is assigned")
	cmd.Flags().IntVar(&leaseMin, "lease", 0, "Optional lease duration in minutes")
	cmd.Flags().StringVar(&execCmd, "exec", "", "Optional shell command to run after claiming ({{task_id}}, {{task_file}}, {{task_title}}, {{agent_id}})")
	_ = cmd.MarkFlagRequired("agent")
	return cmd
}

func drainPending(ctx context.Context, serverURL, agentID string, autoClaim bool, leaseMin int, execCmd string) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("%s/api/v1/agents/%s/pending", serverURL, agentID), nil)
	if err != nil {
		return
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	var res struct {
		Tasks []model.Task `json:"tasks"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return
	}
	for _, t := range res.Tasks {
		handleIncomingAssignment(ctx, serverURL, agentID, t, autoClaim, leaseMin, execCmd)
	}
}

func handleIncomingAssignment(ctx context.Context, serverURL, agentID string, task model.Task, autoClaim bool, leaseMin int, execCmd string) {
	log.Printf("[watch] Detected assigned task %s (%s)", task.ID, task.Title)
	if autoClaim {
		body, _ := json.Marshal(map[string]any{
			"agent_id":      agentID,
			"lease_minutes": leaseMin,
		})
		req, _ := http.NewRequestWithContext(ctx, http.MethodPost, fmt.Sprintf("%s/api/v1/tasks/%s/claim", serverURL, task.ID), bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			log.Printf("[watch] claim %s failed: %v", task.ID, err)
			return
		}
		respBytes, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode >= 300 {
			log.Printf("[watch] claim %s rejected (HTTP %d): %s", task.ID, resp.StatusCode, string(respBytes))
			return
		}
		log.Printf("[watch] Auto-claimed task %s -> in_progress", task.ID)
	}

	if strings.TrimSpace(execCmd) != "" {
		rendered := execCmd
		rendered = strings.ReplaceAll(rendered, "{{task_id}}", task.ID)
		rendered = strings.ReplaceAll(rendered, "{{task_title}}", task.Title)
		rendered = strings.ReplaceAll(rendered, "{{task_file}}", task.FilePath)
		rendered = strings.ReplaceAll(rendered, "{{agent_id}}", agentID)
		go func() {
			var c *exec.Cmd
			if runtime.GOOS == "windows" {
				c = exec.CommandContext(ctx, "cmd", "/C", rendered)
			} else {
				c = exec.CommandContext(ctx, "sh", "-c", rendered)
			}
			c.Stdout = os.Stdout
			c.Stderr = os.Stderr
			if err := c.Run(); err != nil {
				log.Printf("[watch] exec for %s finished with error: %v", task.ID, err)
			}
		}()
	}
}

func streamSSE(ctx context.Context, url string, onEvent func(eventType, data string)) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "text/event-stream")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("unexpected HTTP %d", resp.StatusCode)
	}

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	var eventType, data string
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			if data != "" {
				onEvent(eventType, data)
			}
			eventType = ""
			data = ""
			continue
		}
		if strings.HasPrefix(line, ":") {
			continue
		}
		if strings.HasPrefix(line, "event:") {
			eventType = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		} else if strings.HasPrefix(line, "data:") {
			chunk := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			if data != "" {
				data += "\n" + chunk
			} else {
				data = chunk
			}
		}
	}
	return scanner.Err()
}

func newValidateCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "validate",
		Short: "Validate all board files against the strict YAML Frontmatter schema",
		RunE: func(cmd *cobra.Command, args []string) error {
			st, err := openStore()
			if err != nil {
				return err
			}
			snap := st.Snapshot()
			errs := 0
			for _, iss := range snap.ValidationIssues {
				if iss.Severity == "error" {
					errs++
				}
			}
			printOutput(map[string]any{
				"valid":  errs == 0,
				"issues": snap.ValidationIssues,
			}, func() {
				if len(snap.ValidationIssues) == 0 {
					fmt.Println("OK: all project board files are valid.")
					return
				}
				for _, iss := range snap.ValidationIssues {
					fmt.Printf("[%s] %s (%s): %s\n", strings.ToUpper(iss.Severity), iss.File, iss.Field, iss.Message)
					if iss.Hint != "" {
						fmt.Printf("  Hint: %s\n", iss.Hint)
					}
				}
			})
			if errs > 0 {
				return fmt.Errorf("validation failed with %d error(s)", errs)
			}
			return nil
		},
	}
}

func newPromptCmd() *cobra.Command {
	var snippetOnly bool
	cmd := &cobra.Command{
		Use:   "prompt",
		Short: "Output the canonical Agent Protocol Prompt or concise AGENTS.md snippet",
		RunE: func(cmd *cobra.Command, args []string) error {
			var proj model.ProjectIndex
			if st, err := openStore(); err == nil {
				proj = st.Snapshot().Project
			} else {
				proj = model.ProjectIndex{
					ID:                "your-project",
					Title:             "Your Project",
					BoardDir:          ".pboard",
					IndexFilePath:     "project-board.index.md",
					StalledAfterHours: model.DefaultStalledAfterHours,
				}
			}
			if snippetOnly {
				fmt.Print(protocol.RenderAgentsSnippet(proj))
			} else {
				fmt.Print(protocol.RenderAgentPrompt(proj))
			}
			return nil
		},
	}
	cmd.Flags().BoolVar(&snippetOnly, "snippet", false, "Print concise AGENTS.md / CLAUDE.md snippet")
	return cmd
}

func normalizeLogAddr(addr string) string {
	if strings.HasPrefix(addr, ":") {
		return addr
	}
	return addr
}
