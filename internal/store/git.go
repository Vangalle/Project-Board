package store

import (
	"bytes"
	"context"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/Vangalle/Project-Board/internal/model"
)

// GitEnricher resolves and caches git commit metadata for fast board rendering.
type GitEnricher struct {
	repoDir string
	mu      sync.RWMutex
	cache   map[string]model.GitCommitInfo
}

// NewGitEnricher creates a commit metadata enricher scoped to repoDir.
func NewGitEnricher(repoDir string) *GitEnricher {
	return &GitEnricher{
		repoDir: repoDir,
		cache:   make(map[string]model.GitCommitInfo),
	}
}

// SetRepoDir updates the repository root and clears the cache if changed.
func (g *GitEnricher) SetRepoDir(repoDir string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.repoDir != repoDir {
		g.repoDir = repoDir
		g.cache = make(map[string]model.GitCommitInfo)
	}
}

// EnrichCommits returns cached or freshly queried GitCommitInfo for each commit hash.
func (g *GitEnricher) EnrichCommits(hashes []string) []model.GitCommitInfo {
	if len(hashes) == 0 {
		return nil
	}
	out := make([]model.GitCommitInfo, 0, len(hashes))
	for _, h := range hashes {
		h = strings.TrimSpace(h)
		if h == "" {
			continue
		}
		out = append(out, g.lookup(h))
	}
	return out
}

func (g *GitEnricher) lookup(hash string) model.GitCommitInfo {
	g.mu.RLock()
	if info, ok := g.cache[hash]; ok {
		g.mu.RUnlock()
		return info
	}
	repoDir := g.repoDir
	g.mu.RUnlock()

	info := g.queryGit(repoDir, hash)

	// Cache valid commits permanently (commits are immutable) and invalid ones too until ClearCache
	g.mu.Lock()
	g.cache[hash] = info
	g.mu.Unlock()
	return info
}

func (g *GitEnricher) queryGit(repoDir, hash string) model.GitCommitInfo {
	short := hash
	if len(short) > 7 {
		short = short[:7]
	}
	fallback := model.GitCommitInfo{
		Hash:      hash,
		ShortHash: short,
		Valid:     false,
	}
	if repoDir == "" {
		return fallback
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	// Format: fullHash\x1fshortHash\x1fauthorName\x1fauthorISO8601\x1fsubject
	cmd := exec.CommandContext(ctx, "git", "-C", repoDir, "show", "--no-patch", "--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s", hash)
	var stdout bytes.Buffer
	cmd.Stdout = &stdout
	if err := cmd.Run(); err != nil {
		return fallback
	}

	parts := strings.Split(strings.TrimSpace(stdout.String()), "\x1f")
	if len(parts) < 5 {
		return fallback
	}
	dt, _ := time.Parse(time.RFC3339, parts[3])
	info := model.GitCommitInfo{
		Hash:      parts[0],
		ShortHash: parts[1],
		Author:    parts[2],
		Date:      dt,
		Subject:   parts[4],
		Valid:     true,
	}

	// Query changed files
	fCmd := exec.CommandContext(ctx, "git", "-C", repoDir, "diff-tree", "--no-commit-id", "--name-only", "-r", hash)
	var fOut bytes.Buffer
	fCmd.Stdout = &fOut
	if err := fCmd.Run(); err == nil {
		for _, line := range strings.Split(strings.TrimSpace(fOut.String()), "\n") {
			if line = strings.TrimSpace(line); line != "" {
				info.FilesChanged = append(info.FilesChanged, line)
			}
		}
	}
	return info
}

// DiscoverTaskCommits searches git log for commits mentioning taskID (e.g. "T-001").
func (g *GitEnricher) DiscoverTaskCommits(taskID string, limit int) []model.GitCommitInfo {
	g.mu.RLock()
	repoDir := g.repoDir
	g.mu.RUnlock()

	if repoDir == "" || taskID == "" {
		return nil
	}
	if limit <= 0 {
		limit = 20
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, "git", "-C", repoDir, "log", "--fixed-strings", "--grep="+taskID, "--format=%H", "-n", itoa(limit))
	var stdout bytes.Buffer
	cmd.Stdout = &stdout
	if err := cmd.Run(); err != nil {
		return nil
	}
	var hashes []string
	for _, line := range strings.Split(strings.TrimSpace(stdout.String()), "\n") {
		if line = strings.TrimSpace(line); line != "" {
			hashes = append(hashes, line)
		}
	}
	return g.EnrichCommits(hashes)
}

// ClearInvalid removes cached failed lookups (e.g. if a commit was created or fetched later).
func (g *GitEnricher) ClearInvalid() {
	g.mu.Lock()
	defer g.mu.Unlock()
	for k, v := range g.cache {
		if !v.Valid {
			delete(g.cache, k)
		}
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}
