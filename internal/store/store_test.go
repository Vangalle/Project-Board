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
