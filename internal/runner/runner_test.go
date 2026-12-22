package runner_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/runner"
	"github.com/Vangalle/Project-Board/internal/store"
)

func initTestGitRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	runGit(t, dir, "init", "-b", "main")
	if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte("# Base\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, dir, "add", "README.md")
	runGit(t, dir, "commit", "-m", "initial commit")
	return dir
}

func runGit(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=Tester",
		"GIT_AUTHOR_EMAIL=test@example.com",
		"GIT_COMMITTER_NAME=Tester",
		"GIT_COMMITTER_EMAIL=test@example.com",
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v failed: %v (%s)", args, err, string(out))
	}
	return string(out)
}

func TestWorktreeLifecycleDirectMergeAndClean(t *testing.T) {
	repo := initTestGitRepo(t)

	// 1. Ensure lightweight worktree for codex-backend
	wt, err := runner.EnsureWorktree(repo, "codex-backend", "main")
	if err != nil {
		t.Fatalf("EnsureWorktree failed: %v", err)
	}
	if !wt.Exists || wt.Branch != "pboard/codex-backend" || wt.MergeStatus != "up_to_date" {
		t.Fatalf("unexpected initial worktree status: %+v", wt)
	}

	// 2. Make a clean commit inside the isolated worktree
	if err := os.WriteFile(filepath.Join(wt.Path, "feature.go"), []byte("package main\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, wt.Path, "add", "feature.go")
	runGit(t, wt.Path, "commit", "-m", "feat(T-001): add feature")

	wt2 := runner.InspectWorktree(repo, "codex-backend", "main")
	if wt2.AheadCommits != 1 || wt2.MergeStatus != "clean" || len(wt2.ChangedFiles) != 1 {
		t.Fatalf("expected clean 1-commit ahead worktree, got %+v", wt2)
	}

	// 3. Direct merge with autoClean=true -> merges cleanly & removes worktree+branch!
	if _, err := runner.DirectMerge(repo, "codex-backend", "main", true); err != nil {
		t.Fatalf("DirectMerge failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(repo, "feature.go")); err != nil {
		t.Fatalf("expected feature.go to be merged into main repo: %v", err)
	}
	wtAfter := runner.InspectWorktree(repo, "codex-backend", "main")
	if wtAfter.Exists || wtAfter.MergeStatus != "missing" {
		t.Fatalf("expected worktree auto-cleaned, got %+v", wtAfter)
	}
}

func TestWorktreeConflictDetection(t *testing.T) {
	repo := initTestGitRepo(t)

	wt, err := runner.EnsureWorktree(repo, "pi-frontend", "main")
	if err != nil {
		t.Fatal(err)
	}

	// Modify same line in both main and worktree to produce a real conflict
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("# Main Branch Edit\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", "README.md")
	runGit(t, repo, "commit", "-m", "main edit")

	if err := os.WriteFile(filepath.Join(wt.Path, "README.md"), []byte("# Pi Branch Edit\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, wt.Path, "add", "README.md")
	runGit(t, wt.Path, "commit", "-m", "pi edit")

	status := runner.InspectWorktree(repo, "pi-frontend", "main")
	if status.MergeStatus != "conflict" {
		t.Fatalf("expected merge_status=conflict, got %+v", status)
	}

	// DirectMerge should fail safely and leave repo clean (aborted) for Merge Agent
	if _, err := runner.DirectMerge(repo, "pi-frontend", "main", false); err == nil {
		t.Fatalf("expected DirectMerge to reject conflicted branch")
	}
	porcelain := strings.TrimSpace(runGit(t, repo, "status", "--porcelain"))
	if porcelain != "" {
		t.Fatalf("expected repo clean after aborted conflicted direct merge, got: %q", porcelain)
	}

	// Cleanup worktree cleanly
	if err := runner.CleanWorktree(repo, "pi-frontend", true); err != nil {
		t.Fatalf("CleanWorktree failed: %v", err)
	}
}

func TestPreviewPromptForCodexAndPi(t *testing.T) {
	dir := t.TempDir()
	_, err := store.InitProject(store.InitOptions{
		Dir:        dir,
		Title:      "Runner Preview Test",
		WithSample: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	mgr := runner.NewManager(st)

	codexPrev, err := mgr.PreviewTaskRun("codex-backend", "T-002", "")
	if err != nil {
		t.Fatalf("PreviewTaskRun codex: %v", err)
	}
	if codexPrev.Engine != "codex" || !strings.Contains(codexPrev.Command, "exec --json") {
		t.Fatalf("unexpected codex preview: %+v", codexPrev)
	}

	piPrev, err := mgr.PreviewTaskRun("pi-frontend", "T-004", "")
	if err != nil {
		t.Fatalf("PreviewTaskRun pi: %v", err)
	}
	if piPrev.Engine != "pi" || !strings.Contains(piPrev.Command, "--mode json --no-session") {
		t.Fatalf("unexpected pi preview: %+v", piPrev)
	}

	// Verify agent pause and delete work cleanly
	paused, err := st.SetAgentPaused("pi-frontend", true)
	if err != nil || !paused.Paused {
		t.Fatalf("expected pi-frontend paused=true, got %+v err=%v", paused, err)
	}
	_, err = st.RegisterAgent(model.AgentConfig{ID: "temp-agent", Name: "Temp", Engine: "pi"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.DeleteAgent("temp-agent"); err != nil {
		t.Fatalf("DeleteAgent failed: %v", err)
	}
}
