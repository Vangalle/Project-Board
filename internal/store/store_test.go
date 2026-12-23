package store_test

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/protocol"
	"github.com/Vangalle/Project-Board/internal/store"
)

func TestInitScopeAndFiveStatusesIncludingAutoStalled(t *testing.T) {
	dir := t.TempDir()
	idxPath, err := store.InitProject(store.InitOptions{
		Dir:   dir,
		Title: "Agent PM Test",
	})
	if err != nil {
		t.Fatalf("InitProject failed: %v", err)
	}

	st, err := store.Open(dir)
	if err != nil {
		t.Fatalf("Open(dir) failed: %v", err)
	}

	snap := st.Snapshot()
	if snap.Project.IndexFilePath != idxPath {
		t.Fatalf("expected index %s, got %s", idxPath, snap.Project.IndexFilePath)
	}
	if snap.Project.ResolvedScope != dir {
		t.Fatalf("expected default scope %s, got %s", dir, snap.Project.ResolvedScope)
	}

	// Create a sub-goal
	g, err := st.CreateGoal(store.CreateGoalInput{
		ID:    "G-001",
		Title: "Core Engine",
	})
	if err != nil {
		t.Fatalf("CreateGoal: %v", err)
	}

	baseTime := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	st.SetNowFunc(func() time.Time { return baseTime })

	// 1. Unassigned task
	t1, err := st.CreateTask(store.CreateTaskInput{
		ID:     "T-001",
		GoalID: g.ID,
		Title:  "Unassigned Task",
	})
	if err != nil || t1.EffectiveStatus != model.StatusUnassigned || t1.StatusLabelZH != "未分配" {
		t.Fatalf("expected unassigned/未分配, got %+v err=%v", t1, err)
	}

	// 2. Assigned task (not yet claimed)
	t2, err := st.AssignTask(t1.ID, "agent-backend", "user")
	if err != nil || t2.EffectiveStatus != model.StatusAssigned || t2.StatusLabelZH != "已分配/未开始" {
		t.Fatalf("expected assigned/已分配/未开始, got %+v err=%v", t2, err)
	}
	// Verify claim_request comm file was created
	if len(st.Snapshot().Comms) == 0 || st.Snapshot().Comms[0].Kind != model.CommClaimRequest {
		t.Fatalf("expected claim_request comm message on assign")
	}

	// 3. Claim task -> in_progress
	t3, err := st.ClaimTask(t1.ID, "agent-backend", 60)
	if err != nil || t3.EffectiveStatus != model.StatusInProgress || t3.StatusLabelZH != "任务中" {
		t.Fatalf("expected in_progress/任务中, got %+v err=%v", t3, err)
	}

	// 4. Advance clock by 73 hours (> 3 days) -> auto stalled!
	st.SetNowFunc(func() time.Time { return baseTime.Add(73 * time.Hour) })
	changed := st.RefreshStalledStatuses()
	if !changed {
		t.Fatalf("expected RefreshStalledStatuses to detect >72h stalled task")
	}
	snap = st.Snapshot()
	if snap.Tasks[0].EffectiveStatus != model.StatusStalled || snap.Tasks[0].StatusLabelZH != "已搁置" || !snap.Tasks[0].IsAutoStalled {
		t.Fatalf("expected auto-stalled/已搁置, got %+v", snap.Tasks[0])
	}

	// 5. Post progress update -> recovers back to in_progress
	resumed, err := st.UpdateTask(t1.ID, store.TaskPatch{
		Actor:        "agent-backend",
		ProgressNote: "恢复推进，已完成核心逻辑",
	})
	if err != nil || resumed.EffectiveStatus != model.StatusInProgress || resumed.IsAutoStalled {
		t.Fatalf("expected resumed in_progress, got %+v err=%v", resumed, err)
	}

	// 6. Complete task -> completed
	done, err := st.CompleteTask(t1.ID, "agent-backend", "全部完成", []string{"abc1234"}, []model.CodeFileRef{{Path: "main.go"}})
	if err != nil || done.EffectiveStatus != model.StatusCompleted || done.StatusLabelZH != "已完成" {
		t.Fatalf("expected completed/已完成, got %+v err=%v", done, err)
	}
}

func TestConcurrentClaimRaceSafety(t *testing.T) {
	dir := t.TempDir()
	_, err := store.InitProject(store.InitOptions{Dir: dir, Title: "Race Test"})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = st.CreateGoal(store.CreateGoalInput{ID: "G-001", Title: "Concurrency"})
	_, err = st.CreateTask(store.CreateTaskInput{ID: "T-001", GoalID: "G-001", Title: "Hot Task"})
	if err != nil {
		t.Fatal(err)
	}

	var winners int32
	var rejected int32
	var wg sync.WaitGroup

	for i := 0; i < 10; i++ {
		wg.Add(1)
		agentID := "agent-" + string(rune('a'+i))
		go func(aid string) {
			defer wg.Done()
			_, err := st.ClaimTask("T-001", aid, 30)
			if err == nil {
				atomic.AddInt32(&winners, 1)
			} else if errors.Is(err, store.ErrAlreadyClaimed) {
				atomic.AddInt32(&rejected, 1)
			} else {
				t.Errorf("unexpected error from %s: %v", aid, err)
			}
		}(agentID)
	}
	wg.Wait()

	if winners != 1 {
		t.Fatalf("expected exactly 1 winner in concurrent claim race, got %d (rejected=%d)", winners, rejected)
	}
	if rejected != 9 {
		t.Fatalf("expected 9 ErrAlreadyClaimed rejections, got %d", rejected)
	}
}

func TestAutonomousCreateAndClaim(t *testing.T) {
	dir := t.TempDir()
	_, _ = store.InitProject(store.InitOptions{Dir: dir, Title: "Autonomous Test"})
	st, _ := store.Open(dir)
	_, _ = st.CreateGoal(store.CreateGoalInput{ID: "G-001", Title: "Auto Goal"})

	task, err := st.CreateTask(store.CreateTaskInput{
		GoalID:    "G-001",
		Title:     "Agent Self-Created Task",
		CreatedBy: "agent-alpha",
		AutoClaim: true,
	})
	if err != nil {
		t.Fatalf("CreateTask(AutoClaim): %v", err)
	}
	if task.EffectiveStatus != model.StatusInProgress || task.ClaimedBy != "agent-alpha" || task.Assignee != "agent-alpha" || task.ClaimSource != "self" {
		t.Fatalf("expected self-claimed in_progress task, got %+v", task)
	}

	// Verify direct markdown file claim (terminal agent writes claimed_by without assignee) auto-populates assignee & claim_source="self"
	t2, err := st.CreateTask(store.CreateTaskInput{GoalID: "G-001", Title: "Direct Claim File Test"})
	if err != nil {
		t.Fatal(err)
	}
	rawTask, body, err := protocol.ParseMarkdownFile[model.Task](t2.FilePath)
	if err != nil {
		t.Fatal(err)
	}
	rawTask.ClaimedBy = "pi-terminal-session"
	rawTask.Status = model.StatusInProgress
	if err := protocol.WriteMarkdownFile(t2.FilePath, rawTask, body); err != nil {
		t.Fatal(err)
	}
	snap, err := st.Reload()
	if err != nil {
		t.Fatal(err)
	}
	var reloaded model.Task
	for _, tk := range snap.Tasks {
		if tk.ID == t2.ID {
			reloaded = tk
		}
	}
	if reloaded.Assignee != "pi-terminal-session" || reloaded.ClaimSource != "self" {
		t.Fatalf("expected terminal direct claim to mirror claimed_by->assignee and set claim_source=self, got %+v", reloaded)
	}
}

func TestGitEnrichmentAndCommitDiscovery(t *testing.T) {
	dir := t.TempDir()
	run := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
		cmd.Env = append(os.Environ(),
			"GIT_AUTHOR_NAME=AgentBot",
			"GIT_AUTHOR_EMAIL=agent@example.com",
			"GIT_COMMITTER_NAME=AgentBot",
			"GIT_COMMITTER_EMAIL=agent@example.com",
		)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v failed: %v (%s)", args, err, string(out))
		}
		return string(out)
	}

	run("init")
	if err := os.WriteFile(filepath.Join(dir, "app.go"), []byte("package main\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run("add", "app.go")
	run("commit", "-m", "feat(T-001): add app skeleton")
	sha := run("rev-parse", "HEAD")
	sha = sha[:len(sha)-1]

	_, err := store.InitProject(store.InitOptions{Dir: dir, Title: "Git Project"})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = st.CreateGoal(store.CreateGoalInput{ID: "G-001", Title: "Git Goal"})
	task, err := st.CreateTask(store.CreateTaskInput{
		ID:         "T-001",
		GoalID:     "G-001",
		Title:      "App Skeleton",
		CodeFiles:  []model.CodeFileRef{{Path: "app.go"}},
		GitCommits: []string{sha},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(task.EnrichedCommits) != 1 || !task.EnrichedCommits[0].Valid {
		t.Fatalf("expected valid enriched commit, got %+v", task.EnrichedCommits)
	}
	if task.EnrichedCommits[0].Subject != "feat(T-001): add app skeleton" {
		t.Fatalf("unexpected commit subject: %q", task.EnrichedCommits[0].Subject)
	}
	if task.CodeFiles[0].Exists == nil || !*task.CodeFiles[0].Exists {
		t.Fatalf("expected app.go exists=true")
	}

	discovered := st.Git().DiscoverTaskCommits("T-001", 10)
	if len(discovered) != 1 || discovered[0].Hash != sha {
		t.Fatalf("expected DiscoverTaskCommits to find %s, got %+v", sha, discovered)
	}
}

func TestFSNotifyExternalFileWriteReload(t *testing.T) {
	dir := t.TempDir()
	_, err := store.InitProject(store.InitOptions{Dir: dir, Title: "Watch Test"})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = st.CreateGoal(store.CreateGoalInput{ID: "G-001", Title: "External Files"})

	reloaded := make(chan struct{}, 4)
	st.Subscribe(func(ev store.ChangeEvent) {
		if ev.Type == store.EventBoardReloaded {
			select {
			case reloaded <- struct{}{}:
			default:
			}
		}
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	watcher := store.NewWatcher(st, 30*time.Millisecond, time.Hour)
	go func() { _ = watcher.Run(ctx) }()

	// Give fsnotify a brief moment to attach
	time.Sleep(100 * time.Millisecond)

	// Simulate an external agent writing a task markdown file directly
	extTask := model.Task{
		ID:             "T-099",
		GoalID:         "G-001",
		Title:          "Written Directly By Agent",
		Status:         model.StatusInProgress,
		Assignee:       "agent-direct",
		LastActivityAt: time.Now().UTC(),
	}
	fp := filepath.Join(st.Snapshot().Project.ResolvedBoard, "tasks", "T-099.md")
	if err := protocol.WriteMarkdownFile(fp, extTask, "## 任务描述\nDirect file drop."); err != nil {
		t.Fatal(err)
	}

	select {
	case <-reloaded:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for fsnotify watcher reload")
	}

	found := false
	for _, tk := range st.Snapshot().Tasks {
		if tk.ID == "T-099" && tk.EffectiveStatus == model.StatusInProgress {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected T-099 to be present in reloaded snapshot")
	}
}

func TestMultiLevelGoalAndTaskBranchingStore(t *testing.T) {
	dir := t.TempDir()
	_, err := store.InitProject(store.InitOptions{Dir: dir, Title: "Hierarchy Store Test"})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}

	// Create 3-level goal hierarchy: G-001 -> G-002 -> G-003
	g1, err := st.CreateGoal(store.CreateGoalInput{ID: "G-001", Title: "Root Goal"})
	if err != nil {
		t.Fatal(err)
	}
	g2, err := st.CreateGoal(store.CreateGoalInput{ID: "G-002", Title: "Child Goal", ParentGoal: g1.ID})
	if err != nil {
		t.Fatal(err)
	}
	g3, err := st.CreateGoal(store.CreateGoalInput{ID: "G-003", Title: "Grandchild Goal", ParentGoal: g2.ID})
	if err != nil {
		t.Fatal(err)
	}

	// Cycle prevention on UpdateGoal: G-001 cannot have ParentGoal=G-003
	badParent := g3.ID
	if _, err := st.UpdateGoal(g1.ID, store.GoalPatch{ParentGoal: &badParent}); !errors.Is(err, store.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for parent_goal cycle, got %v", err)
	}

	// Create 3-level task hierarchy: T-001 -> T-002 -> T-003 (auto-inheriting goal_id from parent_task)
	t1, err := st.CreateTask(store.CreateTaskInput{ID: "T-001", GoalID: g3.ID, Title: "Parent Task"})
	if err != nil {
		t.Fatal(err)
	}
	t2, err := st.CreateTask(store.CreateTaskInput{ID: "T-002", ParentTask: t1.ID, Title: "Sub Task"})
	if err != nil {
		t.Fatal(err)
	}
	if t2.GoalID != g3.ID || t2.ParentTask != t1.ID || t2.Depth != 1 {
		t.Fatalf("expected T-002 to inherit goal %s and depth 1, got %+v", g3.ID, t2)
	}
	t3, err := st.CreateTask(store.CreateTaskInput{ID: "T-003", ParentTask: t2.ID, Title: "Sub-Sub Task"})
	if err != nil {
		t.Fatal(err)
	}
	if t3.GoalID != g3.ID || t3.Depth != 2 {
		t.Fatalf("expected T-003 depth 2 under %s, got %+v", g3.ID, t3)
	}

	// Cycle prevention on UpdateTask: T-001 cannot have ParentTask=T-003
	badTaskParent := t3.ID
	if _, err := st.UpdateTask(t1.ID, store.TaskPatch{ParentTask: &badTaskParent}); !errors.Is(err, store.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for parent_task cycle, got %v", err)
	}

	// Complete T-003 and verify roll-up across both Task (T-001) and ancestor Goal (G-001)
	if _, err := st.CompleteTask(t3.ID, "agent-a", "done", nil, nil); err != nil {
		t.Fatal(err)
	}
	snap := st.Snapshot()
	var gotG1 model.Goal
	var gotT1 model.Task
	for _, g := range snap.Goals {
		if g.ID == g1.ID {
			gotG1 = g
		}
	}
	for _, tk := range snap.Tasks {
		if tk.ID == t1.ID {
			gotT1 = tk
		}
	}
	if gotG1.Progress.Total != 3 || gotG1.Progress.Completed != 1 || gotG1.ChildGoalCount != 1 {
		t.Fatalf("expected G-001 rolled-up progress 1/3 and child_goal_count=1, got %+v", gotG1)
	}
	if gotT1.SubtaskProgress == nil || gotT1.SubtaskProgress.Total != 2 || gotT1.SubtaskProgress.Completed != 1 {
		t.Fatalf("expected T-001 subtask progress 1/2, got %+v", gotT1.SubtaskProgress)
	}

	// KanbanView filtered by parent goal G-001 should include descendant G-003 tasks!
	kv := st.KanbanView(g1.ID, "", "")
	totalInKanban := 0
	for _, col := range kv.Columns {
		totalInKanban += col.Count
	}
	if totalInKanban != 3 {
		t.Fatalf("expected KanbanView(G-001) to include 3 descendant tasks, got %d", totalInKanban)
	}

	// Delete middle goal G-002 -> G-003 should automatically re-parent to G-001
	if err := st.DeleteGoal(g2.ID); err != nil {
		t.Fatal(err)
	}
	// Delete middle task T-002 -> T-003 should automatically re-parent to T-001
	if err := st.DeleteTask(t2.ID); err != nil {
		t.Fatal(err)
	}
	snap = st.Snapshot()
	for _, g := range snap.Goals {
		if g.ID == g3.ID && g.ParentGoal != g1.ID {
			t.Fatalf("expected G-003 re-parented to G-001 after deleting G-002, got %q", g.ParentGoal)
		}
	}
	for _, tk := range snap.Tasks {
		if tk.ID == t3.ID && tk.ParentTask != t1.ID {
			t.Fatalf("expected T-003 re-parented to T-001 after deleting T-002, got %q", tk.ParentTask)
		}
	}
	if len(snap.ValidationIssues) != 0 {
		t.Fatalf("expected 0 validation issues after re-parenting deletes, got %+v", snap.ValidationIssues)
	}
}

func TestArchitectureMermaidTwoWayProgressBinding(t *testing.T) {
	dir := t.TempDir()
	_, err := store.InitProject(store.InitOptions{Dir: dir, Title: "Arch Sync Test"})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}

	gCore, err := st.CreateGoal(store.CreateGoalInput{ID: "G-001", Title: "Core", ArchNodes: []string{"core_node"}})
	if err != nil {
		t.Fatal(err)
	}
	gSub, err := st.CreateGoal(store.CreateGoalInput{ID: "G-002", Title: "Sub Core", ParentGoal: gCore.ID})
	if err != nil {
		t.Fatal(err)
	}

	tDone, err := st.CreateTask(store.CreateTaskInput{
		ID:        "T-001",
		GoalID:    gCore.ID,
		Title:     "Build parser",
		ArchNodes: []string{"parser_node"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CompleteTask(tDone.ID, "codex", "done", nil, nil); err != nil {
		t.Fatal(err)
	}

	// Sub-goal task should roll up into core_node (bound to G-001)
	_, err = st.CreateTask(store.CreateTaskInput{
		ID:        "T-002",
		GoalID:    gSub.ID,
		Title:     "Build watcher",
		Assignee:  "codex",
		AutoClaim: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	// Save architecture.md binding api_node in frontmatter; parser_node & core_node are bound from Task/Goal arch_nodes!
	doc, err := st.SaveArchitecture(store.SaveArchitectureInput{
		ID:    "architecture",
		Title: "System Architecture",
		Nodes: map[string]model.ArchNodeBinding{
			"api_node": {Label: "API Gateway", Tasks: []string{"T-002"}},
		},
		Mermaid: "flowchart LR\n  api_node[\"API Gateway\"] --> core_node[\"Core Engine\"]\n  core_node --> parser_node[\"YAML Parser\"]",
	})
	if err != nil {
		t.Fatalf("SaveArchitecture failed: %v", err)
	}

	// Verify parser_node (entity-side task binding) => completed
	pState, ok := doc.NodeStates["parser_node"]
	if !ok || pState.Status != model.StatusCompleted || pState.Progress.Completed != 1 || pState.Progress.Total != 1 {
		t.Fatalf("expected parser_node completed (1/1), got %+v (ok=%v)", pState, ok)
	}
	// Verify core_node (entity-side goal binding rolling up G-001 + child G-002: T-001 done, T-002 in_progress) => in_progress (1/2)
	cState, ok := doc.NodeStates["core_node"]
	if !ok || cState.Status != model.StatusInProgress || cState.Progress.Completed != 1 || cState.Progress.Total != 2 {
		t.Fatalf("expected core_node in_progress (1/2), got %+v (ok=%v)", cState, ok)
	}
	// Verify api_node (architecture.md frontmatter binding to T-002) => in_progress
	aState, ok := doc.NodeStates["api_node"]
	if !ok || aState.Status != model.StatusInProgress || aState.Label != "API Gateway" {
		t.Fatalf("expected api_node in_progress, got %+v (ok=%v)", aState, ok)
	}
	if doc.Summary.TotalNodes != 3 || doc.Summary.CompletedNodes != 1 || doc.Summary.InProgressNodes != 2 {
		t.Fatalf("unexpected arch summary: %+v", doc.Summary)
	}

	// Complete T-002 -> all 3 architecture nodes should automatically turn completed!
	if _, err := st.CompleteTask("T-002", "codex", "watcher done", nil, nil); err != nil {
		t.Fatal(err)
	}
	snap := st.Snapshot()
	if len(snap.Architectures) != 1 || snap.Architectures[0].Summary.CompletedNodes != 3 || snap.Architectures[0].Summary.Percent != 100 {
		t.Fatalf("expected 3/3 (100%%) completed arch nodes after T-002 completion, got %+v", snap.Architectures)
	}
}
