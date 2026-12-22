package runner

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/Vangalle/Project-Board/internal/model"
)

const WorktreeRootDir = ".pboard-worktrees"

// WorktreePath returns the managed lightweight worktree path for agentID.
func WorktreePath(repoDir, agentID string) string {
	return filepath.Join(repoDir, WorktreeRootDir, sanitizeBranchPart(agentID))
}

// WorktreeBranch returns the dedicated branch name for agentID.
func WorktreeBranch(agentID string) string {
	return "pboard/" + sanitizeBranchPart(agentID)
}

// DetectBaseBranch returns the active branch of repoDir (or main/master fallback).
func DetectBaseBranch(repoDir string) string {
	out, err := gitRun(repoDir, "symbolic-ref", "--short", "HEAD")
	if err == nil && strings.TrimSpace(out) != "" {
		return strings.TrimSpace(out)
	}
	for _, b := range []string{"main", "master"} {
		if _, err := gitRun(repoDir, "rev-parse", "--verify", b); err == nil {
			return b
		}
	}
	return "main"
}

// IsGitRepo checks whether repoDir is a valid git repository with at least one commit.
func IsGitRepo(repoDir string) bool {
	if repoDir == "" {
		return false
	}
	_, err := gitRun(repoDir, "rev-parse", "--verify", "HEAD")
	return err == nil
}

// EnsureWorktree creates (if missing) a lightweight git worktree sharing .git objects
// under .pboard-worktrees/<agent-id> on branch pboard/<agent-id>, and adds .pboard-worktrees/
// to .git/info/exclude so git status stays spotless.
func EnsureWorktree(repoDir, agentID, baseBranch string) (model.WorktreeStatus, error) {
	if !IsGitRepo(repoDir) {
		return model.WorktreeStatus{
			AgentID:     agentID,
			MergeStatus: "no_git",
		}, fmt.Errorf("directory %s is not an initialized git repository with commits", repoDir)
	}

	if strings.TrimSpace(baseBranch) == "" {
		baseBranch = DetectBaseBranch(repoDir)
	}
	_ = ensureGitExclude(repoDir, WorktreeRootDir+"/")

	wtPath := WorktreePath(repoDir, agentID)
	branch := WorktreeBranch(agentID)

	if st, err := os.Stat(wtPath); err == nil && st.IsDir() {
		return InspectWorktree(repoDir, agentID, baseBranch), nil
	}

	if err := os.MkdirAll(filepath.Dir(wtPath), 0o755); err != nil {
		return model.WorktreeStatus{}, err
	}

	// Check if branch already exists
	if _, err := gitRun(repoDir, "rev-parse", "--verify", "refs/heads/"+branch); err == nil {
		if _, err := gitRun(repoDir, "worktree", "add", wtPath, branch); err != nil {
			return model.WorktreeStatus{}, fmt.Errorf("git worktree add existing branch %s: %w", branch, err)
		}
	} else {
		if _, err := gitRun(repoDir, "worktree", "add", "-b", branch, wtPath, baseBranch); err != nil {
			return model.WorktreeStatus{}, fmt.Errorf("git worktree add -b %s: %w", branch, err)
		}
	}

	return InspectWorktree(repoDir, agentID, baseBranch), nil
}

// InspectWorktree inspects ahead/behind commits, dirty files, and dry-run merge conflict status.
func InspectWorktree(repoDir, agentID, baseBranch string) model.WorktreeStatus {
	if !IsGitRepo(repoDir) {
		return model.WorktreeStatus{
			AgentID:     agentID,
			Path:        WorktreePath(repoDir, agentID),
			Branch:      WorktreeBranch(agentID),
			MergeStatus: "no_git",
		}
	}
	if strings.TrimSpace(baseBranch) == "" {
		baseBranch = DetectBaseBranch(repoDir)
	}

	wtPath := WorktreePath(repoDir, agentID)
	branch := WorktreeBranch(agentID)
	status := model.WorktreeStatus{
		AgentID:    agentID,
		Path:       wtPath,
		Branch:     branch,
		BaseBranch: baseBranch,
	}

	if st, err := os.Stat(wtPath); err != nil || !st.IsDir() {
		status.Exists = false
		status.MergeStatus = "missing"
		return status
	}
	status.Exists = true

	// Check uncommitted/dirty files inside the worktree
	if porcelain, err := gitRun(wtPath, "status", "--porcelain"); err == nil {
		lines := splitNonEmptyLines(porcelain)
		status.DirtyFiles = len(lines)
	}

	// Ahead / behind counts relative to baseBranch
	if counts, err := gitRun(repoDir, "rev-list", "--left-right", "--count", baseBranch+"..."+branch); err == nil {
		fields := strings.Fields(counts)
		if len(fields) == 2 {
			status.BehindCommits, _ = strconv.Atoi(fields[0])
			status.AheadCommits, _ = strconv.Atoi(fields[1])
		}
	}

	// Changed files relative to baseBranch
	if diffFiles, err := gitRun(repoDir, "diff", "--name-only", baseBranch+"..."+branch); err == nil {
		status.ChangedFiles = splitNonEmptyLines(diffFiles)
	}

	if status.DirtyFiles > 0 {
		status.MergeStatus = "dirty"
		return status
	}
	if status.AheadCommits == 0 {
		status.MergeStatus = "up_to_date"
		return status
	}

	// Zero-touch dry-run merge conflict check using git merge-tree --write-tree
	out, err := gitRun(repoDir, "merge-tree", "--write-tree", baseBranch, branch)
	if err != nil {
		status.MergeStatus = "conflict"
		status.ConflictInfo = strings.TrimSpace(out)
	} else {
		status.MergeStatus = "clean"
	}
	return status
}

// ListWorktrees reports worktree status for all agents configured with isolation="worktree"
// (or any agent that currently has a directory under .pboard-worktrees/).
func ListWorktrees(repoDir string, agents []model.AgentConfig) []model.WorktreeStatus {
	var out []model.WorktreeStatus
	seen := make(map[string]bool)
	for _, a := range agents {
		if a.Isolation == "worktree" || dirExists(WorktreePath(repoDir, a.ID)) {
			seen[a.ID] = true
			out = append(out, InspectWorktree(repoDir, a.ID, a.BaseBranch))
		}
	}
	// Also pick up any orphaned worktree directories under .pboard-worktrees/
	root := filepath.Join(repoDir, WorktreeRootDir)
	if entries, err := os.ReadDir(root); err == nil {
		for _, e := range entries {
			if e.IsDir() && !seen[e.Name()] {
				out = append(out, InspectWorktree(repoDir, e.Name(), ""))
			}
		}
	}
	if out == nil {
		out = []model.WorktreeStatus{}
	}
	return out
}

// DirectMerge performs a fast git merge of pboard/<agentID> into targetBranch when there are no conflicts.
func DirectMerge(repoDir, agentID, targetBranch string, autoClean bool) (string, error) {
	if !IsGitRepo(repoDir) {
		return "", fmt.Errorf("not a git repository: %s", repoDir)
	}
	if strings.TrimSpace(targetBranch) == "" {
		targetBranch = DetectBaseBranch(repoDir)
	}
	branch := WorktreeBranch(agentID)

	// Verify target branch is checked out in main repo
	current, _ := gitRun(repoDir, "symbolic-ref", "--short", "HEAD")
	if strings.TrimSpace(current) != targetBranch {
		if _, err := gitRun(repoDir, "checkout", targetBranch); err != nil {
			return "", fmt.Errorf("checkout %s failed: %w", targetBranch, err)
		}
	}

	msg := fmt.Sprintf("merge(pboard): integrate %s (%s)", agentID, branch)
	out, err := gitRun(repoDir, "merge", "--no-ff", "-m", msg, branch)
	if err != nil {
		// Abort conflicted direct merge cleanly so Merge Agent can handle it!
		_, _ = gitRun(repoDir, "merge", "--abort")
		return out, fmt.Errorf("merge conflict detected (aborted cleanly; invoke Merge Agent to resolve): %s", strings.TrimSpace(out))
	}

	if autoClean {
		_ = CleanWorktree(repoDir, agentID, true)
	}
	return strings.TrimSpace(out), nil
}

// CleanWorktree removes the temporary worktree directory, prunes metadata, and optionally deletes its branch.
func CleanWorktree(repoDir, agentID string, deleteBranch bool) error {
	wtPath := WorktreePath(repoDir, agentID)
	branch := WorktreeBranch(agentID)

	if dirExists(wtPath) {
		if _, err := gitRun(repoDir, "worktree", "remove", "--force", wtPath); err != nil {
			// Fallback: remove directory and prune
			_ = os.RemoveAll(wtPath)
		}
	}
	_, _ = gitRun(repoDir, "worktree", "prune")

	if deleteBranch {
		_, _ = gitRun(repoDir, "branch", "-D", branch)
	}
	return nil
}

func ensureGitExclude(repoDir, pattern string) error {
	gitDirOut, err := gitRun(repoDir, "rev-parse", "--git-common-dir")
	if err != nil {
		return err
	}
	gitDir := strings.TrimSpace(gitDirOut)
	if !filepath.IsAbs(gitDir) {
		gitDir = filepath.Join(repoDir, gitDir)
	}
	excludePath := filepath.Join(gitDir, "info", "exclude")
	_ = os.MkdirAll(filepath.Dir(excludePath), 0o755)
	existing, _ := os.ReadFile(excludePath)
	if strings.Contains(string(existing), pattern) {
		return nil
	}
	f, err := os.OpenFile(excludePath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	prefix := ""
	if len(existing) > 0 && existing[len(existing)-1] != '\n' {
		prefix = "\n"
	}
	_, err = f.WriteString(prefix + pattern + "\n")
	return err
}

func gitRun(dir string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", append([]string{"-C", dir}, args...)...)
	var buf bytes.Buffer
	cmd.Stdout = &buf
	cmd.Stderr = &buf
	err := cmd.Run()
	return buf.String(), err
}

func splitNonEmptyLines(s string) []string {
	var out []string
	for _, line := range strings.Split(strings.TrimSpace(s), "\n") {
		if trimmed := strings.TrimSpace(line); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func dirExists(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.IsDir()
}

func sanitizeBranchPart(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteRune('-')
		}
	}
	res := strings.Trim(b.String(), "-_")
	if res == "" {
		return "agent"
	}
	return res
}
