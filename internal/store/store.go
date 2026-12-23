package store

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/protocol"
)

var (
	ErrNotFound       = errors.New("entity not found")
	ErrAlreadyExists  = errors.New("entity already exists")
	ErrAlreadyClaimed = errors.New("task already claimed by another agent")
	ErrTaskCompleted  = errors.New("task is already completed")
	ErrConflict       = errors.New("optimistic revision conflict")
	ErrInvalidInput   = errors.New("invalid input")
)

// EventType identifies domain mutations and file system reload events.
type EventType string

const (
	EventBoardReloaded EventType = "board.reloaded"
	EventProjectUpdate EventType = "project.updated"
	EventGoalCreated   EventType = "goal.created"
	EventGoalUpdated   EventType = "goal.updated"
	EventGoalDeleted   EventType = "goal.deleted"
	EventTaskCreated   EventType = "task.created"
	EventTaskUpdated   EventType = "task.updated"
	EventTaskAssigned  EventType = "task.assigned"
	EventTaskClaimed   EventType = "task.claimed"
	EventTaskReleased  EventType = "task.released"
	EventTaskCompleted EventType = "task.completed"
	EventTaskDeleted   EventType = "task.deleted"
	EventTaskStalled   EventType = "task.stalled"
	EventCommPosted    EventType = "comm.posted"
	EventArchUpdated   EventType = "architecture.updated"
	EventAgentRunStart EventType = "agent.run.started"
	EventAgentRunLog   EventType = "agent.run.log"
	EventAgentRunEnd   EventType = "agent.run.finished"
	EventWorktreeSync  EventType = "worktree.updated"
)

// ChangeEvent is emitted whenever the store mutates or reloads from disk.
type ChangeEvent struct {
	Type      EventType `json:"type"`
	Version   int64     `json:"version"`
	EntityID  string    `json:"entity_id,omitempty"`
	AgentID   string    `json:"agent_id,omitempty"`
	Timestamp time.Time `json:"timestamp"`
	Payload   any       `json:"payload,omitempty"`
}

// Store manages the file-based project board and maintains an ultra-fast in-memory snapshot.
type Store struct {
	indexPath string
	git       *GitEnricher

	mu       sync.RWMutex
	snapshot model.BoardSnapshot
	version  int64

	writeMu sync.Mutex

	listenersMu sync.RWMutex
	listeners   []func(ChangeEvent)

	nowFn func() time.Time
}

// DiscoverIndexFile resolves a user-supplied file or directory path to a concrete index.md path.
func DiscoverIndexFile(target string) (string, error) {
	if target == "" {
		wd, err := os.Getwd()
		if err != nil {
			return "", err
		}
		target = wd
	}
	abs, err := filepath.Abs(target)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return "", fmt.Errorf("stat %s: %w", abs, err)
	}
	if !info.IsDir() {
		return abs, nil
	}

	candidates := []string{
		filepath.Join(abs, "project-board.index.md"),
		filepath.Join(abs, "pboard.index.md"),
		filepath.Join(abs, ".pboard", "index.md"),
		filepath.Join(abs, "index.md"),
	}
	for _, c := range candidates {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c, nil
		}
	}
	return "", fmt.Errorf("no index file found in %s (expected project-board.index.md, .pboard/index.md, or index.md)", abs)
}

// Open loads a project store from the given index file or directory.
func Open(indexOrDir string) (*Store, error) {
	indexPath, err := DiscoverIndexFile(indexOrDir)
	if err != nil {
		return nil, err
	}
	s := &Store{
		indexPath: indexPath,
		git:       NewGitEnricher(""),
		nowFn:     time.Now,
	}
	if _, err := s.Reload(); err != nil {
		return nil, err
	}
	return s, nil
}

// SetNowFunc overrides the clock (useful for deterministic testing of the 3-day stalled rule).
func (s *Store) SetNowFunc(fn func() time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if fn == nil {
		s.nowFn = time.Now
	} else {
		s.nowFn = fn
	}
}

func (s *Store) now() time.Time {
	s.mu.RLock()
	fn := s.nowFn
	s.mu.RUnlock()
	if fn == nil {
		return time.Now()
	}
	return fn()
}

// IndexPath returns the resolved absolute path of index.md.
func (s *Store) IndexPath() string {
	return s.indexPath
}

// Git returns the underlying GitEnricher.
func (s *Store) Git() *GitEnricher {
	return s.git
}

// Subscribe registers a callback for all store change events.
func (s *Store) Subscribe(fn func(ChangeEvent)) {
	s.listenersMu.Lock()
	defer s.listenersMu.Unlock()
	s.listeners = append(s.listeners, fn)
}

// PublishEvent broadcasts a custom runtime event (e.g. live agent run logs or worktree changes) through the store event bus.
func (s *Store) PublishEvent(ev ChangeEvent) {
	if ev.Version == 0 {
		s.mu.RLock()
		ev.Version = s.version
		s.mu.RUnlock()
	}
	s.emit(ev)
}

func (s *Store) emit(ev ChangeEvent) {
	if ev.Timestamp.IsZero() {
		ev.Timestamp = s.now()
	}
	s.listenersMu.RLock()
	cbs := make([]func(ChangeEvent), len(s.listeners))
	copy(cbs, s.listeners)
	s.listenersMu.RUnlock()

	for _, cb := range cbs {
		cb(ev)
	}
}

// Snapshot returns the current in-memory snapshot (O(1) read lock).
func (s *Store) Snapshot() model.BoardSnapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.snapshot
}

// Reload reads all project files from disk, enriches git & statuses, and swaps the snapshot.
func (s *Store) Reload() (*model.BoardSnapshot, error) {
	return s.reload(false)
}

// ReloadAndNotify reloads from disk and emits an EventBoardReloaded event.
func (s *Store) ReloadAndNotify() (*model.BoardSnapshot, error) {
	return s.reload(true)
}

func (s *Store) reload(emitEvent bool) (*model.BoardSnapshot, error) {
	proj, body, err := protocol.ParseMarkdownFile[model.ProjectIndex](s.indexPath)
	if err != nil {
		return nil, fmt.Errorf("parse index %s: %w", s.indexPath, err)
	}

	indexDir := filepath.Dir(s.indexPath)
	proj.IndexFilePath = s.indexPath
	proj.Body = body
	if proj.SchemaVersion == "" {
		proj.SchemaVersion = "1.0"
	}
	if proj.StalledAfterHours <= 0 {
		proj.StalledAfterHours = model.DefaultStalledAfterHours
	}
	if proj.Agents == nil {
		proj.Agents = []model.AgentConfig{}
	}

	// Resolve project folder scope (Requirement 7: default is index file's directory)
	if proj.Scope == "" || proj.Scope == "." {
		proj.Scope = "."
		proj.ResolvedScope = indexDir
	} else if filepath.IsAbs(proj.Scope) {
		proj.ResolvedScope = filepath.Clean(proj.Scope)
	} else {
		proj.ResolvedScope = filepath.Clean(filepath.Join(indexDir, proj.Scope))
	}

	// Resolve board directory (goals/, tasks/, comms/)
	if proj.BoardDir == "" {
		if filepath.Base(indexDir) == ".pboard" {
			proj.BoardDir = "."
			proj.ResolvedBoard = indexDir
		} else {
			proj.BoardDir = ".pboard"
			proj.ResolvedBoard = filepath.Join(indexDir, ".pboard")
		}
	} else if filepath.IsAbs(proj.BoardDir) {
		proj.ResolvedBoard = filepath.Clean(proj.BoardDir)
	} else {
		proj.ResolvedBoard = filepath.Clean(filepath.Join(indexDir, proj.BoardDir))
	}

	// Resolve git repo
	if proj.GitRepo == "" || proj.GitRepo == "." {
		proj.ResolvedGit = proj.ResolvedScope
	} else if filepath.IsAbs(proj.GitRepo) {
		proj.ResolvedGit = filepath.Clean(proj.GitRepo)
	} else {
		proj.ResolvedGit = filepath.Clean(filepath.Join(indexDir, proj.GitRepo))
	}
	s.git.SetRepoDir(proj.ResolvedGit)

	now := s.now()
	var parseIssues []model.ValidationIssue

	// Load goals
	goals, gIssues := loadGoals(filepath.Join(proj.ResolvedBoard, "goals"))
	parseIssues = append(parseIssues, gIssues...)

	goalTitleMap := make(map[string]string, len(goals))
	for _, g := range goals {
		goalTitleMap[g.ID] = g.Title
	}

	// Load tasks
	tasks, tIssues := loadTasks(filepath.Join(proj.ResolvedBoard, "tasks"))
	parseIssues = append(parseIssues, tIssues...)

	for i := range tasks {
		t := &tasks[i]
		model.ComputeEffectiveStatus(t, now, proj.StalledAfterHours)
		t.GoalTitle = goalTitleMap[t.GoalID]
		t.EnrichedCommits = s.git.EnrichCommits(t.GitCommits)
		for j := range t.CodeFiles {
			cf := &t.CodeFiles[j]
			if cf.Path != "" {
				full := cf.Path
				if !filepath.IsAbs(full) {
					full = filepath.Join(proj.ResolvedScope, cf.Path)
				}
				_, statErr := os.Stat(full)
				exists := statErr == nil
				cf.Exists = &exists
			}
		}
	}

	// Enrich multi-level Goal & Task hierarchy metadata and rolled-up progress
	completedGoals := enrichHierarchy(goals, tasks)

	// Load comms
	comms, cIssues := loadComms(filepath.Join(proj.ResolvedBoard, "comms"))
	parseIssues = append(parseIssues, cIssues...)

	// Load & enrich architecture diagrams with live progress
	architectures, aIssues := loadArchitectures(proj.ResolvedBoard)
	parseIssues = append(parseIssues, aIssues...)
	enrichArchitectures(architectures, goals, tasks)

	// Compute board summary
	summary := computeBoardSummary(goals, completedGoals, tasks)

	// Run schema & integrity validation
	issues := append(parseIssues, protocol.ValidateSnapshot(proj, goals, tasks, comms, architectures...)...)

	s.mu.Lock()
	prevStalled := make(map[string]bool)
	for _, pt := range s.snapshot.Tasks {
		if pt.EffectiveStatus == model.StatusStalled {
			prevStalled[pt.ID] = true
		}
	}
	s.version++
	ver := s.version
	snap := model.BoardSnapshot{
		Version:          ver,
		LoadedAt:         now,
		Project:          proj,
		Goals:            goals,
		Tasks:            tasks,
		Comms:            comms,
		Architectures:    architectures,
		Summary:          summary,
		StatusCatalog:    model.OrderedStatusCatalog(),
		ValidationIssues: issues,
	}
	s.snapshot = snap
	s.mu.Unlock()

	// Emit newly auto-stalled task events if any transitioned
	if ver > 1 {
		for _, t := range tasks {
			if t.EffectiveStatus == model.StatusStalled && !prevStalled[t.ID] && t.IsAutoStalled {
				s.emit(ChangeEvent{
					Type:      EventTaskStalled,
					Version:   ver,
					EntityID:  t.ID,
					AgentID:   t.Assignee,
					Timestamp: now,
					Payload:   t,
				})
			}
		}
	}

	if emitEvent {
		s.emit(ChangeEvent{
			Type:      EventBoardReloaded,
			Version:   ver,
			Timestamp: now,
		})
	}

	return &snap, nil
}

// RefreshStalledStatuses re-evaluates effective statuses in memory (called periodically by ticker)
// without hitting disk, emitting events only if any task newly becomes stalled.
func (s *Store) RefreshStalledStatuses() bool {
	now := s.now()
	s.mu.Lock()
	stalledHours := s.snapshot.Project.StalledAfterHours
	if stalledHours <= 0 {
		stalledHours = model.DefaultStalledAfterHours
	}
	var newlyStalled []model.Task
	changed := false
	for i := range s.snapshot.Tasks {
		prev := s.snapshot.Tasks[i].EffectiveStatus
		model.ComputeEffectiveStatus(&s.snapshot.Tasks[i], now, stalledHours)
		if s.snapshot.Tasks[i].EffectiveStatus != prev {
			changed = true
			if s.snapshot.Tasks[i].EffectiveStatus == model.StatusStalled {
				newlyStalled = append(newlyStalled, s.snapshot.Tasks[i])
			}
		}
	}
	if !changed {
		s.mu.Unlock()
		return false
	}

	// Recompute goal & task hierarchy progress, architecture node statuses & summary
	completedGoals := enrichHierarchy(s.snapshot.Goals, s.snapshot.Tasks)
	enrichArchitectures(s.snapshot.Architectures, s.snapshot.Goals, s.snapshot.Tasks)
	s.snapshot.Summary = computeBoardSummary(s.snapshot.Goals, completedGoals, s.snapshot.Tasks)
	s.version++
	ver := s.version
	s.snapshot.Version = ver
	s.mu.Unlock()

	for _, t := range newlyStalled {
		s.emit(ChangeEvent{
			Type:      EventTaskStalled,
			Version:   ver,
			EntityID:  t.ID,
			AgentID:   t.Assignee,
			Timestamp: now,
			Payload:   t,
		})
	}
	s.emit(ChangeEvent{
		Type:      EventBoardReloaded,
		Version:   ver,
		Timestamp: now,
	})
	return true
}

func loadGoals(dir string) ([]model.Goal, []model.ValidationIssue) {
	goals := []model.Goal{}
	var issues []model.ValidationIssue
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return goals, nil
		}
		issues = append(issues, model.ValidationIssue{
			Severity: "error",
			File:     dir,
			Message:  fmt.Sprintf("failed to read goals directory: %v", err),
		})
		return goals, issues
	}

	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		fp := filepath.Join(dir, e.Name())
		g, body, err := protocol.ParseMarkdownFile[model.Goal](fp)
		if err != nil {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     fp,
				Message:  err.Error(),
			})
			continue
		}
		if g.ID == "" {
			g.ID = strings.TrimSuffix(e.Name(), ".md")
		}
		if g.Status == "" {
			g.Status = model.GoalActive
		}
		if g.TimelineBranch == "" {
			g.TimelineBranch = "main"
		}
		g.Body = body
		g.FilePath = fp
		goals = append(goals, g)
	}

	sort.Slice(goals, func(i, j int) bool {
		if goals[i].Order != goals[j].Order {
			return goals[i].Order < goals[j].Order
		}
		return goals[i].ID < goals[j].ID
	})
	return goals, issues
}

func loadTasks(dir string) ([]model.Task, []model.ValidationIssue) {
	tasks := []model.Task{}
	var issues []model.ValidationIssue
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return tasks, nil
		}
		issues = append(issues, model.ValidationIssue{
			Severity: "error",
			File:     dir,
			Message:  fmt.Sprintf("failed to read tasks directory: %v", err),
		})
		return tasks, issues
	}

	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		fp := filepath.Join(dir, e.Name())
		t, body, err := protocol.ParseMarkdownFile[model.Task](fp)
		if err != nil {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     fp,
				Message:  err.Error(),
			})
			continue
		}
		if t.ID == "" {
			t.ID = strings.TrimSuffix(e.Name(), ".md")
		}
		if t.Priority == "" {
			t.Priority = "P2"
		}
		t.Body = body
		t.FilePath = fp
		tasks = append(tasks, t)
	}

	sort.Slice(tasks, func(i, j int) bool {
		if priorityRank(tasks[i].Priority) != priorityRank(tasks[j].Priority) {
			return priorityRank(tasks[i].Priority) < priorityRank(tasks[j].Priority)
		}
		return tasks[i].ID < tasks[j].ID
	})
	return tasks, issues
}

func loadComms(dir string) ([]model.CommMessage, []model.ValidationIssue) {
	comms := []model.CommMessage{}
	var issues []model.ValidationIssue
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return comms, nil
		}
		issues = append(issues, model.ValidationIssue{
			Severity: "error",
			File:     dir,
			Message:  fmt.Sprintf("failed to read comms directory: %v", err),
		})
		return comms, issues
	}

	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		fp := filepath.Join(dir, e.Name())
		c, body, err := protocol.ParseMarkdownFile[model.CommMessage](fp)
		if err != nil {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     fp,
				Message:  err.Error(),
			})
			continue
		}
		if c.ID == "" {
			c.ID = strings.TrimSuffix(e.Name(), ".md")
		}
		if c.Kind == "" {
			c.Kind = model.CommUpdate
		}
		c.Body = body
		c.FilePath = fp
		comms = append(comms, c)
	}

	sort.Slice(comms, func(i, j int) bool {
		if !comms[i].CreatedAt.Equal(comms[j].CreatedAt) {
			return comms[i].CreatedAt.After(comms[j].CreatedAt) // newest first
		}
		return comms[i].ID > comms[j].ID
	})
	return comms, issues
}

func computeBoardSummary(goals []model.Goal, completedGoals int, tasks []model.Task) model.BoardSummary {
	byStatus := make(map[model.TaskStatus]int, len(model.AllTaskStatuses))
	for _, st := range model.AllTaskStatuses {
		byStatus[st] = 0
	}
	byAgent := make(map[string]int)
	completed := 0
	stalled := 0
	for _, t := range tasks {
		byStatus[t.EffectiveStatus]++
		if t.EffectiveStatus == model.StatusCompleted {
			completed++
		}
		if t.EffectiveStatus == model.StatusStalled {
			stalled++
		}
		if t.Assignee != "" {
			byAgent[t.Assignee]++
		}
	}
	pct := 0.0
	if len(tasks) > 0 {
		pct = float64(int(float64(completed)/float64(len(tasks))*1000+0.5)) / 10
	}
	return model.BoardSummary{
		TotalGoals:     len(goals),
		CompletedGoals: completedGoals,
		TotalTasks:     len(tasks),
		CompletedTasks: completed,
		StalledTasks:   stalled,
		Percent:        pct,
		ByStatus:       byStatus,
		ByAgent:        byAgent,
	}
}

func priorityRank(p string) int {
	switch strings.ToUpper(p) {
	case "P0":
		return 0
	case "P1":
		return 1
	case "P2":
		return 2
	case "P3":
		return 3
	default:
		return 4
	}
}

// KanbanView returns tasks grouped by the 5 canonical status columns with optional filters.
func (s *Store) KanbanView(goalID, agentID, query string) model.KanbanView {
	snap := s.Snapshot()
	q := strings.ToLower(strings.TrimSpace(query))

	colMap := make(map[model.TaskStatus][]model.Task, len(model.AllTaskStatuses))
	for _, st := range model.AllTaskStatuses {
		colMap[st] = []model.Task{}
	}

	var allowedGoals map[string]bool
	if goalID != "" {
		allowedGoals = collectGoalSubtreeIDs(snap.Goals, goalID)
	}

	for _, t := range snap.Tasks {
		if allowedGoals != nil && !allowedGoals[t.GoalID] {
			continue
		}
		if agentID != "" && t.Assignee != agentID {
			continue
		}
		if q != "" {
			haystack := strings.ToLower(t.ID + " " + t.Title + " " + t.Body + " " + t.Assignee + " " + strings.Join(t.Tags, " "))
			if !strings.Contains(haystack, q) {
				continue
			}
		}
		colMap[t.EffectiveStatus] = append(colMap[t.EffectiveStatus], t)
	}

	cols := make([]model.KanbanColumn, 0, len(model.AllTaskStatuses))
	for _, st := range model.AllTaskStatuses {
		list := colMap[st]
		cols = append(cols, model.KanbanColumn{
			Status: model.StatusCatalog[st],
			Count:  len(list),
			Tasks:  list,
		})
	}

	return model.KanbanView{
		Version: snap.Version,
		Project: snap.Project,
		Summary: snap.Summary,
		Columns: cols,
	}
}

// SwimlaneView groups tasks into horizontal swimlanes by "goal" (default), "agent", or "priority".
func (s *Store) SwimlaneView(groupBy string) model.SwimlaneView {
	snap := s.Snapshot()
	if groupBy == "" {
		groupBy = "goal"
	}

	newCols := func() map[model.TaskStatus][]model.Task {
		m := make(map[model.TaskStatus][]model.Task, len(model.AllTaskStatuses))
		for _, st := range model.AllTaskStatuses {
			m[st] = []model.Task{}
		}
		return m
	}

	lanes := []model.Swimlane{}

	switch groupBy {
	case "agent":
		agentMap := make(map[string]model.AgentConfig)
		order := make([]string, 0, len(snap.Project.Agents)+2)
		seen := make(map[string]bool)

		for _, a := range snap.Project.Agents {
			agentMap[a.ID] = a
			if !seen[a.ID] {
				order = append(order, a.ID)
				seen[a.ID] = true
			}
		}
		for _, t := range snap.Tasks {
			key := t.Assignee
			if key == "" {
				key = "_unassigned"
			}
			if !seen[key] {
				order = append(order, key)
				seen[key] = true
			}
		}

		for _, id := range order {
			cols := newCols()
			var laneTasks []model.Task
			for _, t := range snap.Tasks {
				key := t.Assignee
				if key == "" {
					key = "_unassigned"
				}
				if key == id {
					cols[t.EffectiveStatus] = append(cols[t.EffectiveStatus], t)
					laneTasks = append(laneTasks, t)
				}
			}
			title := id
			subtitle := "Dynamic Agent"
			meta := map[string]any{}
			if id == "_unassigned" {
				title = "未分配 (Unassigned)"
				subtitle = "等待指派或由 Agent 自主认领"
			} else if cfg, ok := agentMap[id]; ok {
				if cfg.Name != "" {
					title = cfg.Name
				}
				subtitle = cfg.Role
				meta["auto_claim"] = cfg.AutoClaim
				meta["color"] = cfg.Color
				meta["capabilities"] = cfg.Capabilities
			}
			prog := model.ComputeGoalProgress(laneTasks)
			lanes = append(lanes, model.Swimlane{
				ID:       id,
				Title:    title,
				Subtitle: subtitle,
				Meta:     meta,
				Progress: &prog,
				Columns:  cols,
				Total:    len(laneTasks),
			})
		}

	case "priority":
		priorities := []struct {
			ID    string
			Title string
		}{
			{"P0", "P0 · 最高优先级 (Critical)"},
			{"P1", "P1 · 高优先级 (High)"},
			{"P2", "P2 · 中优先级 (Medium)"},
			{"P3", "P3 · 低优先级 (Low)"},
		}
		for _, p := range priorities {
			cols := newCols()
			var laneTasks []model.Task
			for _, t := range snap.Tasks {
				pr := strings.ToUpper(t.Priority)
				if pr == "" {
					pr = "P2"
				}
				if pr == p.ID {
					cols[t.EffectiveStatus] = append(cols[t.EffectiveStatus], t)
					laneTasks = append(laneTasks, t)
				}
			}
			prog := model.ComputeGoalProgress(laneTasks)
			lanes = append(lanes, model.Swimlane{
				ID:       p.ID,
				Title:    p.Title,
				Progress: &prog,
				Columns:  cols,
				Total:    len(laneTasks),
			})
		}

	default: // "goal"
		groupBy = "goal"
		orderedGoals := orderGoalsHierarchically(snap.Goals)
		goalIDs := make(map[string]bool, len(orderedGoals))
		for _, g := range orderedGoals {
			goalIDs[g.ID] = true
			cols := newCols()
			count := 0
			for _, t := range snap.Tasks {
				if t.GoalID == g.ID {
					cols[t.EffectiveStatus] = append(cols[t.EffectiveStatus], t)
					count++
				}
			}
			prog := g.Progress
			lanes = append(lanes, model.Swimlane{
				ID:       g.ID,
				Title:    g.Title,
				Subtitle: fmt.Sprintf("%s · 分支 %s", g.Era, g.TimelineBranch),
				Meta: map[string]any{
					"status":           g.Status,
					"parent_goal":      g.ParentGoal,
					"depth":            g.Depth,
					"child_goal_count": g.ChildGoalCount,
					"ancestor_ids":     g.AncestorIDs,
					"timeline_branch":  g.TimelineBranch,
					"inherits_from":    g.InheritsFrom,
					"owner_agent":      g.OwnerAgent,
					"era":              g.Era,
				},
				Progress: &prog,
				Columns:  cols,
				Total:    count,
			})
		}
		// Any orphan tasks without a valid goal
		orphanCols := newCols()
		var orphans []model.Task
		for _, t := range snap.Tasks {
			if t.GoalID == "" || !goalIDs[t.GoalID] {
				orphanCols[t.EffectiveStatus] = append(orphanCols[t.EffectiveStatus], t)
				orphans = append(orphans, t)
			}
		}
		if len(orphans) > 0 {
			prog := model.ComputeGoalProgress(orphans)
			lanes = append(lanes, model.Swimlane{
				ID:       "_orphan",
				Title:    "未归属分目标 (Unlinked Tasks)",
				Progress: &prog,
				Columns:  orphanCols,
				Total:    len(orphans),
			})
		}
	}

	return model.SwimlaneView{
		Version:       snap.Version,
		GroupBy:       groupBy,
		StatusCatalog: model.OrderedStatusCatalog(),
		Lanes:         lanes,
	}
}

// --- Write / Mutation Operations ---

// InitOptions configures a new project initialization.
type InitOptions struct {
	Dir        string
	IndexFile  string // default "project-board.index.md"
	BoardDir   string // default ".pboard"
	ID         string
	Title      string
	Body       string
	WithSample bool
}

// InitProject scaffolds a new project index and .pboard directory structure.
func InitProject(opts InitOptions) (string, error) {
	if opts.Dir == "" {
		wd, err := os.Getwd()
		if err != nil {
			return "", err
		}
		opts.Dir = wd
	}
	absDir, err := filepath.Abs(opts.Dir)
	if err != nil {
		return "", err
	}
	if opts.IndexFile == "" {
		opts.IndexFile = "project-board.index.md"
	}
	if opts.BoardDir == "" {
		opts.BoardDir = ".pboard"
	}
	if opts.ID == "" {
		opts.ID = sanitizeSlug(filepath.Base(absDir))
		if opts.ID == "" {
			opts.ID = "project-1"
		}
	}
	if opts.Title == "" {
		opts.Title = filepath.Base(absDir)
	}
	if opts.Body == "" {
		opts.Body = fmt.Sprintf("# %s — 项目总目标\n\n## 核心愿景\n请在此描述本项目的总体目标、核心交付物与验收标准。\n", opts.Title)
	}

	indexPath := opts.IndexFile
	if !filepath.IsAbs(indexPath) {
		indexPath = filepath.Join(absDir, indexPath)
	}
	boardPath := opts.BoardDir
	if !filepath.IsAbs(boardPath) {
		boardPath = filepath.Join(filepath.Dir(indexPath), boardPath)
	}

	for _, sub := range []string{"goals", "tasks", "comms"} {
		if err := os.MkdirAll(filepath.Join(boardPath, sub), 0o755); err != nil {
			return "", err
		}
	}

	now := time.Now().UTC().Truncate(time.Second)
	idx := model.ProjectIndex{
		SchemaVersion:     "1.0",
		ID:                opts.ID,
		Title:             opts.Title,
		Status:            "active",
		Scope:             ".",
		BoardDir:          opts.BoardDir,
		StalledAfterHours: model.DefaultStalledAfterHours,
		CreatedAt:         now,
		UpdatedAt:         now,
		Agents: []model.AgentConfig{
			{
				ID:           "codex-backend",
				Name:         "Codex 后端 Agent",
				Role:         "backend & architecture",
				Color:        "#ff5c1a",
				Capabilities: []string{"go", "api", "storage", "testing"},
				AutoClaim:    true,
				Engine:       "codex",
				Sandbox:      "workspace-write",
				Isolation:    "worktree",
				Trigger:      model.AgentTrigger{Type: "none"},
			},
			{
				ID:           "pi-frontend",
				Name:         "Pi 前端 Agent",
				Role:         "web UI & visualization",
				Color:        "#38bdf8",
				Capabilities: []string{"react", "typescript", "css", "svg"},
				AutoClaim:    true,
				Engine:       "pi",
				Tools:        "read,write,edit,bash",
				Thinking:     "medium",
				Isolation:    "worktree",
				Trigger:      model.AgentTrigger{Type: "none"},
			},
			{
				ID:           "codex-merger",
				Name:         "Merge 合并协调 Agent",
				Role:         "branch merge & conflict resolution",
				Color:        "#10b981",
				Capabilities: []string{"git", "merge", "conflict-resolution", "verification"},
				AutoClaim:    false,
				Engine:       "codex",
				Sandbox:      "workspace-write",
				Isolation:    "shared",
				IsMerger:     true,
				Trigger:      model.AgentTrigger{Type: "none"},
			},
		},
	}

	if err := protocol.WriteMarkdownFile(indexPath, idx, opts.Body); err != nil {
		return "", err
	}

	if opts.WithSample {
		st, err := Open(indexPath)
		if err != nil {
			return "", err
		}
		if err := seedSampleData(st); err != nil {
			return "", err
		}
	}

	return indexPath, nil
}

// ProjectPatch updates top-level index.md fields.
type ProjectPatch struct {
	Title             *string `json:"title,omitempty"`
	Status            *string `json:"status,omitempty"`
	Scope             *string `json:"scope,omitempty"`
	StalledAfterHours *int    `json:"stalled_after_hours,omitempty"`
	Body              *string `json:"body,omitempty"`
}

func (s *Store) UpdateProject(patch ProjectPatch) (model.ProjectIndex, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	proj, body, err := protocol.ParseMarkdownFile[model.ProjectIndex](s.indexPath)
	if err != nil {
		return model.ProjectIndex{}, err
	}
	if patch.Title != nil {
		proj.Title = strings.TrimSpace(*patch.Title)
	}
	if patch.Status != nil {
		proj.Status = strings.TrimSpace(*patch.Status)
	}
	if patch.Scope != nil {
		proj.Scope = strings.TrimSpace(*patch.Scope)
	}
	if patch.StalledAfterHours != nil && *patch.StalledAfterHours > 0 {
		proj.StalledAfterHours = *patch.StalledAfterHours
	}
	if patch.Body != nil {
		body = *patch.Body
	}
	proj.UpdatedAt = s.now().UTC().Truncate(time.Second)

	if err := protocol.WriteMarkdownFile(s.indexPath, proj, body); err != nil {
		return model.ProjectIndex{}, err
	}
	snap, err := s.reload(false)
	if err != nil {
		return model.ProjectIndex{}, err
	}
	s.emit(ChangeEvent{
		Type:     EventProjectUpdate,
		Version:  snap.Version,
		EntityID: snap.Project.ID,
		Payload:  snap.Project,
	})
	return snap.Project, nil
}

// RegisterAgent adds or updates an agent definition in index.md.
func (s *Store) RegisterAgent(cfg model.AgentConfig) (model.ProjectIndex, error) {
	if strings.TrimSpace(cfg.ID) == "" {
		return model.ProjectIndex{}, fmt.Errorf("%w: agent id is required", ErrInvalidInput)
	}
	if cfg.Name == "" {
		cfg.Name = cfg.ID
	}
	if cfg.Trigger.Type == "" {
		cfg.Trigger.Type = "none"
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	proj, body, err := protocol.ParseMarkdownFile[model.ProjectIndex](s.indexPath)
	if err != nil {
		return model.ProjectIndex{}, err
	}
	updated := false
	for i := range proj.Agents {
		if proj.Agents[i].ID == cfg.ID {
			proj.Agents[i] = cfg
			updated = true
			break
		}
	}
	if !updated {
		proj.Agents = append(proj.Agents, cfg)
	}
	proj.UpdatedAt = s.now().UTC().Truncate(time.Second)

	if err := protocol.WriteMarkdownFile(s.indexPath, proj, body); err != nil {
		return model.ProjectIndex{}, err
	}
	snap, err := s.reload(false)
	if err != nil {
		return model.ProjectIndex{}, err
	}
	s.emit(ChangeEvent{
		Type:     EventProjectUpdate,
		Version:  snap.Version,
		EntityID: cfg.ID,
		AgentID:  cfg.ID,
		Payload:  snap.Project,
	})
	return snap.Project, nil
}

// DeleteAgent removes an agent definition from index.md.
func (s *Store) DeleteAgent(agentID string) (model.ProjectIndex, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	proj, body, err := protocol.ParseMarkdownFile[model.ProjectIndex](s.indexPath)
	if err != nil {
		return model.ProjectIndex{}, err
	}
	found := false
	next := make([]model.AgentConfig, 0, len(proj.Agents))
	for _, a := range proj.Agents {
		if a.ID == agentID {
			found = true
			continue
		}
		next = append(next, a)
	}
	if !found {
		return model.ProjectIndex{}, fmt.Errorf("%w: agent %s", ErrNotFound, agentID)
	}
	proj.Agents = next
	proj.UpdatedAt = s.now().UTC().Truncate(time.Second)

	if err := protocol.WriteMarkdownFile(s.indexPath, proj, body); err != nil {
		return model.ProjectIndex{}, err
	}
	snap, err := s.reload(false)
	if err != nil {
		return model.ProjectIndex{}, err
	}
	s.emit(ChangeEvent{
		Type:     EventProjectUpdate,
		Version:  snap.Version,
		EntityID: agentID,
		AgentID:  agentID,
		Payload:  snap.Project,
	})
	return snap.Project, nil
}

// SetAgentPaused toggles whether an agent accepts automatic task claims.
func (s *Store) SetAgentPaused(agentID string, paused bool) (model.AgentConfig, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	proj, body, err := protocol.ParseMarkdownFile[model.ProjectIndex](s.indexPath)
	if err != nil {
		return model.AgentConfig{}, err
	}
	var updated model.AgentConfig
	found := false
	for i := range proj.Agents {
		if proj.Agents[i].ID == agentID {
			proj.Agents[i].Paused = paused
			updated = proj.Agents[i]
			found = true
			break
		}
	}
	if !found {
		return model.AgentConfig{}, fmt.Errorf("%w: agent %s", ErrNotFound, agentID)
	}
	proj.UpdatedAt = s.now().UTC().Truncate(time.Second)
	if err := protocol.WriteMarkdownFile(s.indexPath, proj, body); err != nil {
		return model.AgentConfig{}, err
	}
	snap, err := s.reload(false)
	if err != nil {
		return model.AgentConfig{}, err
	}
	s.emit(ChangeEvent{
		Type:     EventProjectUpdate,
		Version:  snap.Version,
		EntityID: agentID,
		AgentID:  agentID,
		Payload:  snap.Project,
	})
	return updated, nil
}

// CreateGoalInput specifies fields when creating a sub-goal.
type CreateGoalInput struct {
	ID             string           `json:"id,omitempty"`
	Title          string           `json:"title"`
	Status         model.GoalStatus `json:"status,omitempty"`
	Order          int              `json:"order,omitempty"`
	ParentGoal     string           `json:"parent_goal,omitempty"`
	InheritsFrom   []string         `json:"inherits_from,omitempty"`
	TimelineBranch string           `json:"timeline_branch,omitempty"`
	Era            string           `json:"era,omitempty"`
	OwnerAgent     string           `json:"owner_agent,omitempty"`
	ArchNodes      []string         `json:"arch_nodes,omitempty"`
	Tags           []string         `json:"tags,omitempty"`
	CreatedBy      string           `json:"created_by,omitempty"`
	TargetDate     *time.Time       `json:"target_date,omitempty"`
	Body           string           `json:"body,omitempty"`
}

func (s *Store) CreateGoal(in CreateGoalInput) (model.Goal, error) {
	if strings.TrimSpace(in.Title) == "" {
		return model.Goal{}, fmt.Errorf("%w: goal title is required", ErrInvalidInput)
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	id := strings.TrimSpace(in.ID)
	if id == "" {
		id = nextSequentialID("G-", extractGoalIDs(snap.Goals))
	}
	if err := validateEntityID(id); err != nil {
		return model.Goal{}, err
	}
	goalFile := filepath.Join(snap.Project.ResolvedBoard, "goals", id+".md")
	if _, err := os.Stat(goalFile); err == nil {
		return model.Goal{}, fmt.Errorf("%w: goal %s", ErrAlreadyExists, id)
	}

	now := s.now().UTC().Truncate(time.Second)
	status := in.Status
	if status == "" {
		status = model.GoalActive
	}
	branch := in.TimelineBranch
	if branch == "" {
		branch = "main"
	}
	order := in.Order
	if order == 0 {
		order = len(snap.Goals) + 1
	}

	parentGoal := strings.TrimSpace(in.ParentGoal)
	if parentGoal != "" {
		if parentGoal == id {
			return model.Goal{}, fmt.Errorf("%w: goal %s cannot be its own parent_goal", ErrInvalidInput, id)
		}
		if _, ok := findGoal(snap.Goals, parentGoal); !ok {
			return model.Goal{}, fmt.Errorf("%w: unknown parent_goal %s", ErrInvalidInput, parentGoal)
		}
	}

	g := model.Goal{
		ID:             id,
		Title:          strings.TrimSpace(in.Title),
		Status:         status,
		Order:          order,
		ParentGoal:     parentGoal,
		InheritsFrom:   in.InheritsFrom,
		TimelineBranch: branch,
		Era:            strings.TrimSpace(in.Era),
		OwnerAgent:     strings.TrimSpace(in.OwnerAgent),
		ArchNodes:      cleanStringSlice(in.ArchNodes),
		Tags:           in.Tags,
		CreatedBy:      strings.TrimSpace(in.CreatedBy),
		CreatedAt:      now,
		UpdatedAt:      now,
		TargetDate:     in.TargetDate,
	}
	body := in.Body
	if strings.TrimSpace(body) == "" {
		body = fmt.Sprintf("## 分目标说明\n\n%s\n", g.Title)
	}

	if err := protocol.WriteMarkdownFile(goalFile, g, body); err != nil {
		return model.Goal{}, err
	}

	newSnap, err := s.reload(false)
	if err != nil {
		return model.Goal{}, err
	}
	created, _ := findGoal(newSnap.Goals, id)
	s.emit(ChangeEvent{
		Type:     EventGoalCreated,
		Version:  newSnap.Version,
		EntityID: id,
		AgentID:  created.OwnerAgent,
		Payload:  created,
	})
	return created, nil
}

// GoalPatch represents partial updates to a goal.
type GoalPatch struct {
	Title          *string           `json:"title,omitempty"`
	Status         *model.GoalStatus `json:"status,omitempty"`
	Order          *int              `json:"order,omitempty"`
	ParentGoal     *string           `json:"parent_goal,omitempty"`
	InheritsFrom   *[]string         `json:"inherits_from,omitempty"`
	TimelineBranch *string           `json:"timeline_branch,omitempty"`
	Era            *string           `json:"era,omitempty"`
	OwnerAgent     *string           `json:"owner_agent,omitempty"`
	ArchNodes      *[]string         `json:"arch_nodes,omitempty"`
	Tags           *[]string         `json:"tags,omitempty"`
	TargetDate     *time.Time        `json:"target_date,omitempty"`
	Body           *string           `json:"body,omitempty"`
}

func (s *Store) UpdateGoal(id string, patch GoalPatch) (model.Goal, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	existing, ok := findGoal(snap.Goals, id)
	if !ok {
		return model.Goal{}, fmt.Errorf("%w: goal %s", ErrNotFound, id)
	}

	g, body, err := protocol.ParseMarkdownFile[model.Goal](existing.FilePath)
	if err != nil {
		return model.Goal{}, err
	}
	if patch.Title != nil {
		g.Title = strings.TrimSpace(*patch.Title)
	}
	if patch.Status != nil {
		g.Status = *patch.Status
	}
	if patch.Order != nil {
		g.Order = *patch.Order
	}
	if patch.ParentGoal != nil {
		nextParent := strings.TrimSpace(*patch.ParentGoal)
		if nextParent != "" {
			if nextParent == id {
				return model.Goal{}, fmt.Errorf("%w: goal %s cannot be its own parent_goal", ErrInvalidInput, id)
			}
			if _, ok := findGoal(snap.Goals, nextParent); !ok {
				return model.Goal{}, fmt.Errorf("%w: unknown parent_goal %s", ErrInvalidInput, nextParent)
			}
			if isGoalDescendant(snap.Goals, id, nextParent) {
				return model.Goal{}, fmt.Errorf("%w: setting parent_goal=%s on %s would create a cycle", ErrInvalidInput, nextParent, id)
			}
		}
		g.ParentGoal = nextParent
	}
	if patch.InheritsFrom != nil {
		g.InheritsFrom = *patch.InheritsFrom
	}
	if patch.TimelineBranch != nil {
		g.TimelineBranch = strings.TrimSpace(*patch.TimelineBranch)
	}
	if patch.Era != nil {
		g.Era = strings.TrimSpace(*patch.Era)
	}
	if patch.OwnerAgent != nil {
		g.OwnerAgent = strings.TrimSpace(*patch.OwnerAgent)
	}
	if patch.ArchNodes != nil {
		g.ArchNodes = cleanStringSlice(*patch.ArchNodes)
	}
	if patch.Tags != nil {
		g.Tags = *patch.Tags
	}
	if patch.TargetDate != nil {
		g.TargetDate = patch.TargetDate
	}
	if patch.Body != nil {
		body = *patch.Body
	}
	g.UpdatedAt = s.now().UTC().Truncate(time.Second)

	if err := protocol.WriteMarkdownFile(existing.FilePath, g, body); err != nil {
		return model.Goal{}, err
	}
	newSnap, err := s.reload(false)
	if err != nil {
		return model.Goal{}, err
	}
	updated, _ := findGoal(newSnap.Goals, id)
	s.emit(ChangeEvent{
		Type:     EventGoalUpdated,
		Version:  newSnap.Version,
		EntityID: id,
		AgentID:  updated.OwnerAgent,
		Payload:  updated,
	})
	return updated, nil
}

func (s *Store) DeleteGoal(id string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	existing, ok := findGoal(snap.Goals, id)
	if !ok {
		return fmt.Errorf("%w: goal %s", ErrNotFound, id)
	}
	if err := os.Remove(existing.FilePath); err != nil {
		return err
	}
	// Re-parent direct child goals to the deleted goal's parent to avoid dangling parent_goal links
	for _, cg := range snap.Goals {
		if cg.ParentGoal == id {
			parsed, body, err := protocol.ParseMarkdownFile[model.Goal](cg.FilePath)
			if err == nil {
				parsed.ParentGoal = existing.ParentGoal
				parsed.UpdatedAt = s.now().UTC().Truncate(time.Second)
				_ = protocol.WriteMarkdownFile(cg.FilePath, parsed, body)
			}
		}
	}
	newSnap, err := s.reload(false)
	if err != nil {
		return err
	}
	s.emit(ChangeEvent{
		Type:     EventGoalDeleted,
		Version:  newSnap.Version,
		EntityID: id,
	})
	return nil
}

// CreateTaskInput specifies fields when creating a task.
// Agents can set AutoClaim=true with CreatedBy/Assignee to atomically create & claim (Requirement 9).
type CreateTaskInput struct {
	ID           string              `json:"id,omitempty"`
	GoalID       string              `json:"goal_id"`
	ParentTask   string              `json:"parent_task,omitempty"`
	Title        string              `json:"title"`
	Priority     string              `json:"priority,omitempty"`
	Assignee     string              `json:"assignee,omitempty"`
	DependsOn    []string            `json:"depends_on,omitempty"`
	CodeFiles    []model.CodeFileRef `json:"code_files,omitempty"`
	GitCommits   []string            `json:"git_commits,omitempty"`
	ArchNodes    []string            `json:"arch_nodes,omitempty"`
	Tags         []string            `json:"tags,omitempty"`
	CreatedBy    string              `json:"created_by,omitempty"`
	Body         string              `json:"body,omitempty"`
	AutoClaim    bool                `json:"auto_claim,omitempty"`
	LeaseMinutes int                 `json:"lease_minutes,omitempty"`
}

func (s *Store) CreateTask(in CreateTaskInput) (model.Task, error) {
	if strings.TrimSpace(in.Title) == "" {
		return model.Task{}, fmt.Errorf("%w: task title is required", ErrInvalidInput)
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	id := strings.TrimSpace(in.ID)
	if id == "" {
		id = nextSequentialID("T-", extractTaskIDs(snap.Tasks))
	}
	if err := validateEntityID(id); err != nil {
		return model.Task{}, err
	}
	taskFile := filepath.Join(snap.Project.ResolvedBoard, "tasks", id+".md")
	if _, err := os.Stat(taskFile); err == nil {
		return model.Task{}, fmt.Errorf("%w: task %s", ErrAlreadyExists, id)
	}

	now := s.now().UTC().Truncate(time.Second)
	priority := strings.ToUpper(strings.TrimSpace(in.Priority))
	if priority == "" {
		priority = "P2"
	}
	assignee := strings.TrimSpace(in.Assignee)
	createdBy := strings.TrimSpace(in.CreatedBy)

	status := model.StatusUnassigned
	var assignedAt, startedAt, claimedAt, leaseExp *time.Time
	claimedBy := ""

	if in.AutoClaim {
		claimer := assignee
		if claimer == "" {
			claimer = createdBy
		}
		if claimer == "" {
			return model.Task{}, fmt.Errorf("%w: auto_claim requires assignee or created_by", ErrInvalidInput)
		}
		assignee = claimer
		claimedBy = claimer
		status = model.StatusInProgress
		assignedAt = &now
		startedAt = &now
		claimedAt = &now
		if in.LeaseMinutes > 0 {
			exp := now.Add(time.Duration(in.LeaseMinutes) * time.Minute)
			leaseExp = &exp
		}
	} else if assignee != "" {
		status = model.StatusAssigned
		assignedAt = &now
	}

	parentTask := strings.TrimSpace(in.ParentTask)
	goalID := strings.TrimSpace(in.GoalID)
	if parentTask != "" {
		if parentTask == id {
			return model.Task{}, fmt.Errorf("%w: task %s cannot be its own parent_task", ErrInvalidInput, id)
		}
		pt, ok := findTask(snap.Tasks, parentTask)
		if !ok {
			return model.Task{}, fmt.Errorf("%w: unknown parent_task %s", ErrInvalidInput, parentTask)
		}
		if goalID == "" {
			goalID = pt.GoalID
		}
	}

	t := model.Task{
		ID:             id,
		GoalID:         goalID,
		ParentTask:     parentTask,
		Title:          strings.TrimSpace(in.Title),
		Status:         status,
		Priority:       priority,
		Assignee:       assignee,
		AssignedBy:     resolveInitialAssignedBy(assignee, createdBy, in.AutoClaim),
		ClaimedBy:      claimedBy,
		ClaimedAt:      claimedAt,
		LeaseExpiresAt: leaseExp,
		DependsOn:      in.DependsOn,
		CodeFiles:      in.CodeFiles,
		GitCommits:     in.GitCommits,
		ArchNodes:      cleanStringSlice(in.ArchNodes),
		Tags:           in.Tags,
		CreatedBy:      createdBy,
		CreatedAt:      now,
		AssignedAt:     assignedAt,
		StartedAt:      startedAt,
		LastActivityAt: now,
		Revision:       1,
	}

	body := strings.TrimSpace(in.Body)
	if body == "" {
		body = fmt.Sprintf("## 任务描述\n\n%s\n\n## 验收标准\n\n- [ ] 完成核心实现与自测\n", t.Title)
	}
	actor := createdBy
	if actor == "" {
		actor = "system"
	}
	if in.AutoClaim {
		body = appendProgressLog(body, now, claimedBy, "自主创建并认领任务，进入任务中")
	} else {
		body = appendProgressLog(body, now, actor, "创建任务")
	}

	if err := protocol.WriteMarkdownFile(taskFile, t, body); err != nil {
		return model.Task{}, err
	}

	// If created with an assignee (not auto-claimed), drop a claim_request comm file
	if status == model.StatusAssigned && assignee != "" {
		_ = s.writeCommLocked(snap.Project.ResolvedBoard, model.CommMessage{
			TaskID:    id,
			GoalID:    t.GoalID,
			FromAgent: actor,
			ToAgent:   assignee,
			Kind:      model.CommClaimRequest,
			CreatedAt: now,
			Body:      fmt.Sprintf("新任务 **%s**（%s）已分配给你，请自动认领并开始处理。", id, t.Title),
		})
	}

	newSnap, err := s.reload(false)
	if err != nil {
		return model.Task{}, err
	}
	created, _ := findTask(newSnap.Tasks, id)
	s.emit(ChangeEvent{
		Type:     EventTaskCreated,
		Version:  newSnap.Version,
		EntityID: id,
		AgentID:  created.Assignee,
		Payload:  created,
	})
	if status == model.StatusAssigned && assignee != "" {
		s.emit(ChangeEvent{
			Type:     EventTaskAssigned,
			Version:  newSnap.Version,
			EntityID: id,
			AgentID:  assignee,
			Payload:  created,
		})
	}
	return created, nil
}

// TaskPatch updates mutable fields of a task.
type TaskPatch struct {
	GoalID           *string              `json:"goal_id,omitempty"`
	ParentTask       *string              `json:"parent_task,omitempty"`
	Title            *string              `json:"title,omitempty"`
	Status           *model.TaskStatus    `json:"status,omitempty"`
	Priority         *string              `json:"priority,omitempty"`
	Assignee         *string              `json:"assignee,omitempty"`
	DependsOn        *[]string            `json:"depends_on,omitempty"`
	CodeFiles        *[]model.CodeFileRef `json:"code_files,omitempty"`
	AddCodeFiles     []model.CodeFileRef  `json:"add_code_files,omitempty"`
	GitCommits       *[]string            `json:"git_commits,omitempty"`
	AddGitCommits    []string             `json:"add_git_commits,omitempty"`
	ArchNodes        *[]string            `json:"arch_nodes,omitempty"`
	Tags             *[]string            `json:"tags,omitempty"`
	Body             *string              `json:"body,omitempty"`
	ProgressNote     string               `json:"progress_note,omitempty"`
	Actor            string               `json:"actor,omitempty"`
	ExpectedRevision *int                 `json:"expected_revision,omitempty"`
}

func (s *Store) UpdateTask(id string, patch TaskPatch) (model.Task, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	existing, ok := findTask(snap.Tasks, id)
	if !ok {
		return model.Task{}, fmt.Errorf("%w: task %s", ErrNotFound, id)
	}

	t, body, err := protocol.ParseMarkdownFile[model.Task](existing.FilePath)
	if err != nil {
		return model.Task{}, err
	}
	if patch.ExpectedRevision != nil && t.Revision != *patch.ExpectedRevision {
		return model.Task{}, fmt.Errorf("%w: expected rev %d, actual %d", ErrConflict, *patch.ExpectedRevision, t.Revision)
	}

	now := s.now().UTC().Truncate(time.Second)
	prevAssignee := t.Assignee
	prevStatus := t.Status

	if patch.GoalID != nil {
		t.GoalID = strings.TrimSpace(*patch.GoalID)
	}
	if patch.ParentTask != nil {
		nextParent := strings.TrimSpace(*patch.ParentTask)
		if nextParent != "" {
			if nextParent == id {
				return model.Task{}, fmt.Errorf("%w: task %s cannot be its own parent_task", ErrInvalidInput, id)
			}
			pt, ok := findTask(snap.Tasks, nextParent)
			if !ok {
				return model.Task{}, fmt.Errorf("%w: unknown parent_task %s", ErrInvalidInput, nextParent)
			}
			if isTaskDescendant(snap.Tasks, id, nextParent) {
				return model.Task{}, fmt.Errorf("%w: setting parent_task=%s on %s would create a cycle", ErrInvalidInput, nextParent, id)
			}
			if patch.GoalID == nil && pt.GoalID != "" {
				t.GoalID = pt.GoalID
			}
		}
		t.ParentTask = nextParent
	}
	if patch.Title != nil {
		t.Title = strings.TrimSpace(*patch.Title)
	}
	if patch.Priority != nil {
		t.Priority = strings.ToUpper(strings.TrimSpace(*patch.Priority))
	}
	if patch.Assignee != nil {
		t.Assignee = strings.TrimSpace(*patch.Assignee)
		if t.Assignee != "" && t.Assignee != prevAssignee {
			t.AssignedAt = &now
			if t.Status == model.StatusUnassigned {
				t.Status = model.StatusAssigned
			}
		} else if t.Assignee == "" && t.Status == model.StatusAssigned {
			t.Status = model.StatusUnassigned
		}
	}
	if patch.Status != nil {
		if err := model.ValidateStatusTransition(*patch.Status, t.Assignee); err != nil {
			return model.Task{}, fmt.Errorf("%w: %v", ErrInvalidInput, err)
		}
		t.Status = *patch.Status
		switch *patch.Status {
		case model.StatusInProgress:
			if t.StartedAt == nil {
				t.StartedAt = &now
			}
			t.CompletedAt = nil
		case model.StatusCompleted:
			t.CompletedAt = &now
		case model.StatusUnassigned:
			t.Assignee = ""
			t.ClaimedBy = ""
			t.ClaimedAt = nil
			t.LeaseExpiresAt = nil
		}
	}
	if patch.DependsOn != nil {
		t.DependsOn = *patch.DependsOn
	}
	if patch.CodeFiles != nil {
		t.CodeFiles = *patch.CodeFiles
	}
	for _, cf := range patch.AddCodeFiles {
		t.CodeFiles = appendUniqueCodeFile(t.CodeFiles, cf)
	}
	if patch.GitCommits != nil {
		t.GitCommits = *patch.GitCommits
	}
	for _, c := range patch.AddGitCommits {
		t.GitCommits = appendUniqueString(t.GitCommits, strings.TrimSpace(c))
	}
	if patch.Tags != nil {
		t.Tags = *patch.Tags
	}
	if patch.ArchNodes != nil {
		t.ArchNodes = cleanStringSlice(*patch.ArchNodes)
	}
	if patch.Body != nil {
		body = *patch.Body
	}
	if strings.TrimSpace(patch.ProgressNote) != "" {
		actor := patch.Actor
		if actor == "" {
			actor = t.Assignee
		}
		if actor == "" {
			actor = "system"
		}
		body = appendProgressLog(body, now, actor, patch.ProgressNote)
		// If a stalled task gets active progress, automatically resume it unless explicitly set otherwise
		if t.Status == model.StatusStalled && patch.Status == nil {
			t.Status = model.StatusInProgress
		}
	}

	t.LastActivityAt = now
	t.Revision++

	if err := protocol.WriteMarkdownFile(existing.FilePath, t, body); err != nil {
		return model.Task{}, err
	}

	newSnap, err := s.reload(false)
	if err != nil {
		return model.Task{}, err
	}
	updated, _ := findTask(newSnap.Tasks, id)
	s.emit(ChangeEvent{
		Type:     EventTaskUpdated,
		Version:  newSnap.Version,
		EntityID: id,
		AgentID:  updated.Assignee,
		Payload:  updated,
	})
	if updated.Assignee != "" && (updated.Assignee != prevAssignee || (prevStatus == model.StatusUnassigned && updated.Status == model.StatusAssigned)) {
		s.emit(ChangeEvent{
			Type:     EventTaskAssigned,
			Version:  newSnap.Version,
			EntityID: id,
			AgentID:  updated.Assignee,
			Payload:  updated,
		})
	}
	return updated, nil
}

// AssignTask assigns a task to agentID (or unassigns if agentID == ""), writes a claim_request
// comm file, and emits EventTaskAssigned so the auto-claim engine can wake/notify the agent.
func (s *Store) AssignTask(id, agentID, actor string) (model.Task, error) {
	agentID = strings.TrimSpace(agentID)
	if actor == "" {
		actor = "user"
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	existing, ok := findTask(snap.Tasks, id)
	if !ok {
		return model.Task{}, fmt.Errorf("%w: task %s", ErrNotFound, id)
	}

	t, body, err := protocol.ParseMarkdownFile[model.Task](existing.FilePath)
	if err != nil {
		return model.Task{}, err
	}
	if t.Status == model.StatusCompleted {
		return model.Task{}, fmt.Errorf("%w: %s", ErrTaskCompleted, id)
	}

	now := s.now().UTC().Truncate(time.Second)
	t.Assignee = agentID
	t.LastActivityAt = now
	t.Revision++

	if agentID == "" {
		t.Status = model.StatusUnassigned
		t.AssignedBy = ""
		t.ClaimedBy = ""
		t.ClaimedAt = nil
		t.LeaseExpiresAt = nil
		t.AssignedAt = nil
		body = appendProgressLog(body, now, actor, "取消分配，退回未分配状态")
	} else {
		// Reassigning clears previous claim if moving to another agent
		if t.ClaimedBy != agentID {
			t.ClaimedBy = ""
			t.ClaimedAt = nil
			t.LeaseExpiresAt = nil
			t.Status = model.StatusAssigned
		}
		t.AssignedBy = actor
		t.AssignedAt = &now
		body = appendProgressLog(body, now, actor, fmt.Sprintf("分配任务给 %s（等待自动认领）", agentID))
		_ = s.writeCommLocked(snap.Project.ResolvedBoard, model.CommMessage{
			TaskID:    id,
			GoalID:    t.GoalID,
			FromAgent: actor,
			ToAgent:   agentID,
			Kind:      model.CommClaimRequest,
			CreatedAt: now,
			Body:      fmt.Sprintf("任务 **%s**（%s）已分配给你。\n\n任务文件：`%s`\n请执行认领（`claim`）并推进任务。", id, t.Title, existing.FilePath),
		})
	}

	if err := protocol.WriteMarkdownFile(existing.FilePath, t, body); err != nil {
		return model.Task{}, err
	}

	newSnap, err := s.reload(false)
	if err != nil {
		return model.Task{}, err
	}
	updated, _ := findTask(newSnap.Tasks, id)

	if agentID != "" {
		s.emit(ChangeEvent{
			Type:     EventTaskAssigned,
			Version:  newSnap.Version,
			EntityID: id,
			AgentID:  agentID,
			Payload:  updated,
		})
	} else {
		s.emit(ChangeEvent{
			Type:     EventTaskUpdated,
			Version:  newSnap.Version,
			EntityID: id,
			Payload:  updated,
		})
	}
	return updated, nil
}

// ClaimTask atomically claims a task for agentID, preventing duplicate claims by concurrent agents.
func (s *Store) ClaimTask(id, agentID string, leaseMinutes int) (model.Task, error) {
	agentID = strings.TrimSpace(agentID)
	if agentID == "" {
		return model.Task{}, fmt.Errorf("%w: agent_id is required to claim a task", ErrInvalidInput)
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	existing, ok := findTask(snap.Tasks, id)
	if !ok {
		return model.Task{}, fmt.Errorf("%w: task %s", ErrNotFound, id)
	}

	t, body, err := protocol.ParseMarkdownFile[model.Task](existing.FilePath)
	if err != nil {
		return model.Task{}, err
	}
	if t.Status == model.StatusCompleted {
		return model.Task{}, fmt.Errorf("%w: %s", ErrTaskCompleted, id)
	}

	now := s.now().UTC().Truncate(time.Second)

	// Reject if actively claimed by another agent (unless lease expired)
	if t.ClaimedBy != "" && t.ClaimedBy != agentID {
		leaseActive := t.LeaseExpiresAt == nil || t.LeaseExpiresAt.After(now)
		if leaseActive && t.Status == model.StatusInProgress {
			return model.Task{}, fmt.Errorf("%w: claimed by %s", ErrAlreadyClaimed, t.ClaimedBy)
		}
	}
	// Reject if explicitly assigned to a different agent (unless unassigned or assigned to self)
	if t.Assignee != "" && t.Assignee != agentID && t.Status == model.StatusAssigned {
		return model.Task{}, fmt.Errorf("%w: task is assigned to %s", ErrAlreadyClaimed, t.Assignee)
	}

	t.Assignee = agentID
	if t.AssignedBy == "" {
		t.AssignedBy = "self"
	}
	t.ClaimedBy = agentID
	t.ClaimedAt = &now
	if t.AssignedAt == nil {
		t.AssignedAt = &now
	}
	if t.StartedAt == nil {
		t.StartedAt = &now
	}
	if leaseMinutes > 0 {
		exp := now.Add(time.Duration(leaseMinutes) * time.Minute)
		t.LeaseExpiresAt = &exp
	} else {
		t.LeaseExpiresAt = nil
	}
	t.Status = model.StatusInProgress
	t.LastActivityAt = now
	t.Revision++

	body = appendProgressLog(body, now, agentID, "认领任务，进入任务中")
	if err := protocol.WriteMarkdownFile(existing.FilePath, t, body); err != nil {
		return model.Task{}, err
	}

	_ = s.writeCommLocked(snap.Project.ResolvedBoard, model.CommMessage{
		TaskID:    id,
		GoalID:    t.GoalID,
		FromAgent: agentID,
		ToAgent:   "*",
		Kind:      model.CommClaimAck,
		CreatedAt: now,
		Body:      fmt.Sprintf("Agent **%s** 已认领任务 **%s**（%s），开始执行。", agentID, id, t.Title),
	})

	newSnap, err := s.reload(false)
	if err != nil {
		return model.Task{}, err
	}
	updated, _ := findTask(newSnap.Tasks, id)
	s.emit(ChangeEvent{
		Type:     EventTaskClaimed,
		Version:  newSnap.Version,
		EntityID: id,
		AgentID:  agentID,
		Payload:  updated,
	})
	return updated, nil
}

// ReleaseTask releases an agent's claim on a task so another agent can pick it up.
func (s *Store) ReleaseTask(id, agentID, reason string) (model.Task, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	existing, ok := findTask(snap.Tasks, id)
	if !ok {
		return model.Task{}, fmt.Errorf("%w: task %s", ErrNotFound, id)
	}
	t, body, err := protocol.ParseMarkdownFile[model.Task](existing.FilePath)
	if err != nil {
		return model.Task{}, err
	}
	now := s.now().UTC().Truncate(time.Second)
	actor := agentID
	if actor == "" {
		actor = t.ClaimedBy
	}
	if actor == "" {
		actor = "system"
	}

	t.Assignee = ""
	t.AssignedBy = ""
	t.ClaimedBy = ""
	t.ClaimedAt = nil
	t.LeaseExpiresAt = nil
	t.Status = model.StatusUnassigned
	t.LastActivityAt = now
	t.Revision++

	note := "释放任务认领，退回未分配"
	if strings.TrimSpace(reason) != "" {
		note += "：" + strings.TrimSpace(reason)
	}
	body = appendProgressLog(body, now, actor, note)

	if err := protocol.WriteMarkdownFile(existing.FilePath, t, body); err != nil {
		return model.Task{}, err
	}
	newSnap, err := s.reload(false)
	if err != nil {
		return model.Task{}, err
	}
	updated, _ := findTask(newSnap.Tasks, id)
	s.emit(ChangeEvent{
		Type:     EventTaskReleased,
		Version:  newSnap.Version,
		EntityID: id,
		AgentID:  actor,
		Payload:  updated,
	})
	return updated, nil
}

// CompleteTask marks a task completed, linking commits and code files.
func (s *Store) CompleteTask(id, agentID, summary string, commits []string, codeFiles []model.CodeFileRef) (model.Task, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	existing, ok := findTask(snap.Tasks, id)
	if !ok {
		return model.Task{}, fmt.Errorf("%w: task %s", ErrNotFound, id)
	}
	t, body, err := protocol.ParseMarkdownFile[model.Task](existing.FilePath)
	if err != nil {
		return model.Task{}, err
	}
	now := s.now().UTC().Truncate(time.Second)
	actor := strings.TrimSpace(agentID)
	if actor == "" {
		actor = t.ClaimedBy
	}
	if actor == "" {
		actor = t.Assignee
	}
	if actor == "" {
		actor = "system"
	}

	for _, c := range commits {
		t.GitCommits = appendUniqueString(t.GitCommits, strings.TrimSpace(c))
	}
	for _, cf := range codeFiles {
		t.CodeFiles = appendUniqueCodeFile(t.CodeFiles, cf)
	}

	t.Status = model.StatusCompleted
	t.CompletedAt = &now
	t.LastActivityAt = now
	t.LeaseExpiresAt = nil
	t.Revision++

	note := "任务完成"
	if strings.TrimSpace(summary) != "" {
		note += "：" + strings.TrimSpace(summary)
	}
	body = appendProgressLog(body, now, actor, note)

	if err := protocol.WriteMarkdownFile(existing.FilePath, t, body); err != nil {
		return model.Task{}, err
	}

	_ = s.writeCommLocked(snap.Project.ResolvedBoard, model.CommMessage{
		TaskID:    id,
		GoalID:    t.GoalID,
		FromAgent: actor,
		ToAgent:   "*",
		Kind:      model.CommUpdate,
		CreatedAt: now,
		Body:      fmt.Sprintf("任务 **%s**（%s）已完成。%s", id, t.Title, strings.TrimSpace(summary)),
	})

	newSnap, err := s.reload(false)
	if err != nil {
		return model.Task{}, err
	}
	updated, _ := findTask(newSnap.Tasks, id)
	s.emit(ChangeEvent{
		Type:     EventTaskCompleted,
		Version:  newSnap.Version,
		EntityID: id,
		AgentID:  actor,
		Payload:  updated,
	})
	return updated, nil
}

func (s *Store) DeleteTask(id string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	existing, ok := findTask(snap.Tasks, id)
	if !ok {
		return fmt.Errorf("%w: task %s", ErrNotFound, id)
	}
	if err := os.Remove(existing.FilePath); err != nil {
		return err
	}
	// Re-parent direct child subtasks to the deleted task's parent to avoid dangling parent_task links
	for _, ct := range snap.Tasks {
		if ct.ParentTask == id {
			parsed, body, err := protocol.ParseMarkdownFile[model.Task](ct.FilePath)
			if err == nil {
				parsed.ParentTask = existing.ParentTask
				parsed.LastActivityAt = s.now().UTC().Truncate(time.Second)
				parsed.Revision++
				_ = protocol.WriteMarkdownFile(ct.FilePath, parsed, body)
			}
		}
	}
	newSnap, err := s.reload(false)
	if err != nil {
		return err
	}
	s.emit(ChangeEvent{
		Type:     EventTaskDeleted,
		Version:  newSnap.Version,
		EntityID: id,
	})
	return nil
}

// PostCommInput defines fields to write a new inter-agent communication file.
type PostCommInput struct {
	TaskID    string         `json:"task_id,omitempty"`
	GoalID    string         `json:"goal_id,omitempty"`
	FromAgent string         `json:"from_agent"`
	ToAgent   string         `json:"to_agent"`
	Kind      model.CommKind `json:"kind,omitempty"`
	Body      string         `json:"body"`
}

func (s *Store) PostComm(in PostCommInput) (model.CommMessage, error) {
	if strings.TrimSpace(in.FromAgent) == "" || strings.TrimSpace(in.ToAgent) == "" {
		return model.CommMessage{}, fmt.Errorf("%w: from_agent and to_agent are required", ErrInvalidInput)
	}
	if strings.TrimSpace(in.Body) == "" {
		return model.CommMessage{}, fmt.Errorf("%w: message body is required", ErrInvalidInput)
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	now := s.now().UTC().Truncate(time.Second)
	kind := in.Kind
	if kind == "" {
		kind = model.CommUpdate
	}

	msg := model.CommMessage{
		TaskID:    strings.TrimSpace(in.TaskID),
		GoalID:    strings.TrimSpace(in.GoalID),
		FromAgent: strings.TrimSpace(in.FromAgent),
		ToAgent:   strings.TrimSpace(in.ToAgent),
		Kind:      kind,
		CreatedAt: now,
		Body:      strings.TrimSpace(in.Body),
	}
	written, err := s.writeCommLockedReturn(snap.Project.ResolvedBoard, msg)
	if err != nil {
		return model.CommMessage{}, err
	}

	newSnap, err := s.reload(false)
	if err != nil {
		return model.CommMessage{}, err
	}
	s.emit(ChangeEvent{
		Type:     EventCommPosted,
		Version:  newSnap.Version,
		EntityID: written.ID,
		AgentID:  written.ToAgent,
		Payload:  written,
	})
	return written, nil
}

// MarkCommRead records that agentID has read the message.
func (s *Store) MarkCommRead(id, agentID string) (model.CommMessage, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	var target *model.CommMessage
	for i := range snap.Comms {
		if snap.Comms[i].ID == id {
			target = &snap.Comms[i]
			break
		}
	}
	if target == nil {
		return model.CommMessage{}, fmt.Errorf("%w: comm %s", ErrNotFound, id)
	}

	msg, body, err := protocol.ParseMarkdownFile[model.CommMessage](target.FilePath)
	if err != nil {
		return model.CommMessage{}, err
	}
	msg.ReadBy = appendUniqueString(msg.ReadBy, strings.TrimSpace(agentID))
	if err := protocol.WriteMarkdownFile(target.FilePath, msg, body); err != nil {
		return model.CommMessage{}, err
	}
	if _, err := s.reload(false); err != nil {
		return model.CommMessage{}, err
	}
	msg.Body = body
	msg.FilePath = target.FilePath
	return msg, nil
}

// PendingForAgent returns all tasks currently assigned to agentID waiting to be claimed (status == assigned).
func (s *Store) PendingForAgent(agentID string) []model.Task {
	snap := s.Snapshot()
	out := []model.Task{}
	for _, t := range snap.Tasks {
		if t.Assignee == agentID && t.EffectiveStatus == model.StatusAssigned {
			out = append(out, t)
		}
	}
	return out
}

func (s *Store) writeCommLocked(boardDir string, msg model.CommMessage) error {
	_, err := s.writeCommLockedReturn(boardDir, msg)
	return err
}

func (s *Store) writeCommLockedReturn(boardDir string, msg model.CommMessage) (model.CommMessage, error) {
	if msg.CreatedAt.IsZero() {
		msg.CreatedAt = s.now().UTC().Truncate(time.Second)
	}
	if msg.ID == "" {
		ts := msg.CreatedAt.Format("20060102-150405")
		slug := sanitizeSlug(msg.FromAgent)
		if slug == "" {
			slug = "agent"
		}
		// Ensure uniqueness even within the same second
		base := fmt.Sprintf("M-%s-%s", ts, slug)
		id := base
		for n := 1; ; n++ {
			fp := filepath.Join(boardDir, "comms", id+".md")
			if _, err := os.Stat(fp); os.IsNotExist(err) {
				break
			}
			id = fmt.Sprintf("%s-%d", base, n)
		}
		msg.ID = id
	}
	fp := filepath.Join(boardDir, "comms", msg.ID+".md")
	msg.FilePath = fp
	if err := protocol.WriteMarkdownFile(fp, msg, msg.Body); err != nil {
		return model.CommMessage{}, err
	}
	return msg, nil
}

// --- Helpers ---

var idRegex = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`)

func validateEntityID(id string) error {
	if !idRegex.MatchString(id) {
		return fmt.Errorf("%w: id %q must match ^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$", ErrInvalidInput, id)
	}
	return nil
}

func sanitizeSlug(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else if r == ' ' || r == '.' {
			b.WriteRune('-')
		}
	}
	return strings.Trim(b.String(), "-_")
}

func nextSequentialID(prefix string, existing []string) string {
	maxNum := 0
	for _, id := range existing {
		if strings.HasPrefix(id, prefix) {
			if n, err := strconv.Atoi(strings.TrimPrefix(id, prefix)); err == nil && n > maxNum {
				maxNum = n
			}
		}
	}
	return fmt.Sprintf("%s%03d", prefix, maxNum+1)
}

func extractGoalIDs(goals []model.Goal) []string {
	ids := make([]string, len(goals))
	for i, g := range goals {
		ids[i] = g.ID
	}
	return ids
}

func extractTaskIDs(tasks []model.Task) []string {
	ids := make([]string, len(tasks))
	for i, t := range tasks {
		ids[i] = t.ID
	}
	return ids
}

func findGoal(goals []model.Goal, id string) (model.Goal, bool) {
	for _, g := range goals {
		if g.ID == id {
			return g, true
		}
	}
	return model.Goal{}, false
}

func findTask(tasks []model.Task, id string) (model.Task, bool) {
	for _, t := range tasks {
		if t.ID == id {
			return t, true
		}
	}
	return model.Task{}, false
}

// enrichHierarchy populates Goal (Depth, AncestorIDs, ChildGoalCount, rolled-up Progress)
// and Task (Depth, ParentTaskTitle, SubtaskCount, SubtaskProgress) metadata in place.
// Returns the count of completed goals (including rolled-up completion).
func enrichHierarchy(goals []model.Goal, tasks []model.Task) int {
	// 1. Task hierarchy enrichment
	taskIndex := make(map[string]int, len(tasks))
	childTasks := make(map[string][]int)
	for i := range tasks {
		taskIndex[tasks[i].ID] = i
	}
	for i := range tasks {
		p := tasks[i].ParentTask
		if p != "" && p != tasks[i].ID {
			if pIdx, ok := taskIndex[p]; ok {
				tasks[i].ParentTaskTitle = tasks[pIdx].Title
				childTasks[p] = append(childTasks[p], i)
				continue
			}
		}
		tasks[i].ParentTaskTitle = ""
	}
	for i := range tasks {
		// Depth (cycle-safe)
		depth := 0
		seen := map[string]bool{tasks[i].ID: true}
		cur := tasks[i].ParentTask
		for cur != "" && !seen[cur] {
			pIdx, ok := taskIndex[cur]
			if !ok {
				break
			}
			seen[cur] = true
			depth++
			cur = tasks[pIdx].ParentTask
		}
		tasks[i].Depth = depth
		tasks[i].SubtaskCount = len(childTasks[tasks[i].ID])

		// Descendant subtasks roll-up (cycle-safe BFS)
		if len(childTasks[tasks[i].ID]) > 0 {
			var desc []model.Task
			vis := map[string]bool{tasks[i].ID: true}
			queue := append([]int{}, childTasks[tasks[i].ID]...)
			for len(queue) > 0 {
				idx := queue[0]
				queue = queue[1:]
				tid := tasks[idx].ID
				if vis[tid] {
					continue
				}
				vis[tid] = true
				desc = append(desc, tasks[idx])
				queue = append(queue, childTasks[tid]...)
			}
			if len(desc) > 0 {
				prog := model.ComputeGoalProgress(desc)
				tasks[i].SubtaskProgress = &prog
			} else {
				tasks[i].SubtaskProgress = nil
			}
		} else {
			tasks[i].SubtaskProgress = nil
		}
	}

	// 2. Goal hierarchy enrichment & rolled-up progress
	goalIndex := make(map[string]int, len(goals))
	childGoals := make(map[string][]int)
	for i := range goals {
		goalIndex[goals[i].ID] = i
	}
	for i := range goals {
		p := goals[i].ParentGoal
		if p != "" && p != goals[i].ID {
			if _, ok := goalIndex[p]; ok {
				childGoals[p] = append(childGoals[p], i)
			}
		}
	}

	tasksByGoal := make(map[string][]model.Task)
	for _, t := range tasks {
		tasksByGoal[t.GoalID] = append(tasksByGoal[t.GoalID], t)
	}

	completedGoals := 0
	for i := range goals {
		gID := goals[i].ID
		// Ancestors & Depth (cycle-safe)
		var revAnc []string
		seen := map[string]bool{gID: true}
		cur := goals[i].ParentGoal
		for cur != "" && !seen[cur] {
			pIdx, ok := goalIndex[cur]
			if !ok {
				break
			}
			seen[cur] = true
			revAnc = append(revAnc, cur)
			cur = goals[pIdx].ParentGoal
		}
		for l, r := 0, len(revAnc)-1; l < r; l, r = l+1, r-1 {
			revAnc[l], revAnc[r] = revAnc[r], revAnc[l]
		}
		goals[i].AncestorIDs = revAnc
		goals[i].Depth = len(revAnc)
		goals[i].ChildGoalCount = len(childGoals[gID])

		// Roll up tasks across this goal and all descendant goals (cycle-safe BFS)
		var subtreeTasks []model.Task
		visGoals := map[string]bool{}
		queue := []string{gID}
		for len(queue) > 0 {
			curr := queue[0]
			queue = queue[1:]
			if visGoals[curr] {
				continue
			}
			visGoals[curr] = true
			subtreeTasks = append(subtreeTasks, tasksByGoal[curr]...)
			for _, cIdx := range childGoals[curr] {
				queue = append(queue, goals[cIdx].ID)
			}
		}
		goals[i].Progress = model.ComputeGoalProgress(subtreeTasks)
		if goals[i].Status == model.GoalCompleted || (goals[i].Progress.Total > 0 && goals[i].Progress.Completed == goals[i].Progress.Total) {
			completedGoals++
		}
	}
	return completedGoals
}

func collectGoalSubtreeIDs(goals []model.Goal, rootID string) map[string]bool {
	children := make(map[string][]string)
	for _, g := range goals {
		if g.ParentGoal != "" && g.ParentGoal != g.ID {
			children[g.ParentGoal] = append(children[g.ParentGoal], g.ID)
		}
	}
	out := map[string]bool{}
	queue := []string{rootID}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		if out[cur] {
			continue
		}
		out[cur] = true
		queue = append(queue, children[cur]...)
	}
	return out
}

func orderGoalsHierarchically(goals []model.Goal) []model.Goal {
	goalMap := make(map[string]model.Goal, len(goals))
	children := make(map[string][]model.Goal)
	var roots []model.Goal
	for _, g := range goals {
		goalMap[g.ID] = g
	}
	for _, g := range goals {
		if g.ParentGoal != "" && g.ParentGoal != g.ID {
			if _, ok := goalMap[g.ParentGoal]; ok {
				children[g.ParentGoal] = append(children[g.ParentGoal], g)
				continue
			}
		}
		roots = append(roots, g)
	}
	out := make([]model.Goal, 0, len(goals))
	visited := make(map[string]bool, len(goals))
	var walk func(g model.Goal)
	walk = func(g model.Goal) {
		if visited[g.ID] {
			return
		}
		visited[g.ID] = true
		out = append(out, g)
		for _, ch := range children[g.ID] {
			walk(ch)
		}
	}
	for _, r := range roots {
		walk(r)
	}
	for _, g := range goals {
		walk(g)
	}
	return out
}

func isGoalDescendant(goals []model.Goal, ancestorID, candidateID string) bool {
	goalMap := make(map[string]model.Goal, len(goals))
	for _, g := range goals {
		goalMap[g.ID] = g
	}
	seen := map[string]bool{}
	cur := candidateID
	for cur != "" && !seen[cur] {
		if cur == ancestorID {
			return true
		}
		seen[cur] = true
		g, ok := goalMap[cur]
		if !ok {
			break
		}
		cur = g.ParentGoal
	}
	return false
}

func isTaskDescendant(tasks []model.Task, ancestorID, candidateID string) bool {
	taskMap := make(map[string]model.Task, len(tasks))
	for _, t := range tasks {
		taskMap[t.ID] = t
	}
	seen := map[string]bool{}
	cur := candidateID
	for cur != "" && !seen[cur] {
		if cur == ancestorID {
			return true
		}
		seen[cur] = true
		t, ok := taskMap[cur]
		if !ok {
			break
		}
		cur = t.ParentTask
	}
	return false
}

func resolveInitialAssignedBy(assignee, createdBy string, autoClaim bool) string {
	if assignee == "" {
		return ""
	}
	if autoClaim && (createdBy == "" || createdBy == assignee) {
		return "self"
	}
	if createdBy != "" {
		return createdBy
	}
	return "user"
}

func appendUniqueString(list []string, val string) []string {
	if val == "" {
		return list
	}
	for _, item := range list {
		if item == val {
			return list
		}
	}
	return append(list, val)
}

func cleanStringSlice(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	out := make([]string, 0, len(in))
	for _, v := range in {
		v = strings.TrimSpace(v)
		if v != "" {
			out = appendUniqueString(out, v)
		}
	}
	return out
}

func appendUniqueCodeFile(list []model.CodeFileRef, ref model.CodeFileRef) []model.CodeFileRef {
	if ref.Path == "" {
		return list
	}
	for i, item := range list {
		if item.Path == ref.Path {
			if ref.Lines != "" {
				list[i].Lines = ref.Lines
			}
			if ref.Symbol != "" {
				list[i].Symbol = ref.Symbol
			}
			return list
		}
	}
	return append(list, ref)
}

func appendProgressLog(body string, ts time.Time, actor, note string) string {
	entry := fmt.Sprintf("- `%s` [%s] %s", ts.Format(time.RFC3339), actor, strings.TrimSpace(note))
	const heading = "## 进度日志"
	if strings.Contains(body, heading) {
		return strings.TrimRight(body, "\n") + "\n" + entry + "\n"
	}
	if strings.TrimSpace(body) == "" {
		return heading + "\n\n" + entry + "\n"
	}
	return strings.TrimRight(body, "\n") + "\n\n" + heading + "\n\n" + entry + "\n"
}

func seedSampleData(st *Store) error {
	// Create sample goals with timeline branching & merging!
	_, err := st.CreateGoal(CreateGoalInput{
		ID:             "G-001",
		Title:          "定义文件协议与核心存储引擎",
		Status:         model.GoalCompleted,
		Order:          1,
		TimelineBranch: "main",
		Era:            "Phase 1 · 基础设施",
		OwnerAgent:     "codex-backend",
		CreatedBy:      "codex-backend",
		Body:           "## 分目标说明\n\n确立 `index.md` + `goals/*.md` + `tasks/*.md` + `comms/*.md` 协议，实现原子读写与实时监听。",
	})
	if err != nil {
		return err
	}
	_, err = st.CreateGoal(CreateGoalInput{
		ID:             "G-002",
		Title:          "构建 Agent 接入层（MCP + CLI + 自动认领）",
		Status:         model.GoalActive,
		Order:          2,
		ParentGoal:     "G-001",
		InheritsFrom:   []string{"G-001"},
		TimelineBranch: "main",
		Era:            "Phase 2 · 协同引擎",
		OwnerAgent:     "codex-backend",
		CreatedBy:      "codex-backend",
		Body:           "## 分目标说明\n\n继承 G-001 存储引擎，提供 MCP Server、CLI 与看板分配自动认领机制。",
	})
	if err != nil {
		return err
	}
	_, err = st.CreateGoal(CreateGoalInput{
		ID:             "G-003",
		Title:          "Web 看板、泳道与分支时间线 UI",
		Status:         model.GoalActive,
		Order:          3,
		ParentGoal:     "G-001",
		InheritsFrom:   []string{"G-001"},
		TimelineBranch: "timeline-ui",
		Era:            "Phase 2 · 可视化分支",
		OwnerAgent:     "pi-frontend",
		CreatedBy:      "codex-backend",
		Body:           "## 分目标说明\n\n从 G-001 分叉出的并行可视化分支，输出高密度极客风格网页 UI。",
	})
	if err != nil {
		return err
	}
	_, err = st.CreateGoal(CreateGoalInput{
		ID:             "G-004",
		Title:          "分支合并与多 Agent 端到端验收",
		Status:         model.GoalPlanned,
		Order:          4,
		InheritsFrom:   []string{"G-002", "G-003"},
		TimelineBranch: "main",
		Era:            "Phase 3 · 汇合发布",
		OwnerAgent:     "codex-merger",
		CreatedBy:      "codex-merger",
		Body:           "## 分目标说明\n\n由 Merge Agent 汇合后端分支（G-002）与前端分支（G-003），完成全链路回归验收。",
	})
	if err != nil {
		return err
	}

	// Create sample tasks covering all 5 statuses (including an auto-stalled >3 days task!)
	t1, err := st.CreateTask(CreateTaskInput{
		ID:        "T-001",
		GoalID:    "G-001",
		Title:     "实现 YAML Frontmatter 解析器与原子文件写入",
		Priority:  "P0",
		CreatedBy: "codex-backend",
		Assignee:  "codex-backend",
		AutoClaim: true,
		CodeFiles: []model.CodeFileRef{{Path: "internal/protocol/frontmatter.go"}},
		Tags:      []string{"protocol", "storage"},
	})
	if err != nil {
		return err
	}
	_, _ = st.CompleteTask(t1.ID, "codex-backend", "完成解析器、格式化器与临时文件原子重命名写入", nil, nil)

	_, err = st.CreateTask(CreateTaskInput{
		ID:        "T-002",
		GoalID:    "G-002",
		Title:     "实现 MCP Server 工具集与自动认领协议",
		Priority:  "P0",
		CreatedBy: "codex-backend",
		Assignee:  "codex-backend",
		AutoClaim: true,
		CodeFiles: []model.CodeFileRef{{Path: "internal/mcpserver/mcp.go"}},
		Tags:      []string{"mcp", "auto-claim"},
	})
	if err != nil {
		return err
	}

	_, err = st.CreateTask(CreateTaskInput{
		ID:        "T-003",
		GoalID:    "G-002",
		Title:     "接入 Codex / Pi 控制面板与 Worktree 隔离",
		Priority:  "P1",
		CreatedBy: "codex-backend",
		Assignee:  "codex-backend",
		Tags:      []string{"runner", "worktree"},
	})
	if err != nil {
		return err
	}

	_, err = st.CreateTask(CreateTaskInput{
		ID:        "T-004",
		GoalID:    "G-003",
		Title:     "完善极客看板多配色方案与交互细节",
		Priority:  "P1",
		CreatedBy: "pi-frontend",
		Tags:      []string{"ui", "kanban", "swimlane"},
	})
	if err != nil {
		return err
	}

	// Create a task whose last_activity_at is 4 days ago to demonstrate auto "已搁置" (> 3 days)
	t5, err := st.CreateTask(CreateTaskInput{
		ID:        "T-005",
		GoalID:    "G-003",
		Title:     "时间线分支光轨与平滑缩放性能优化",
		Priority:  "P2",
		CreatedBy: "pi-frontend",
		Assignee:  "pi-frontend",
		AutoClaim: true,
		Tags:      []string{"graph", "timeline"},
	})
	if err != nil {
		return err
	}
	// Backdate last_activity_at by 96 hours (4 days) to show auto-stalled detection
	fourDaysAgo := time.Now().UTC().Add(-96 * time.Hour).Truncate(time.Second)
	parsed, body, err := protocol.ParseMarkdownFile[model.Task](t5.FilePath)
	if err == nil {
		parsed.LastActivityAt = fourDaysAgo
		parsed.StartedAt = &fourDaysAgo
		_ = protocol.WriteMarkdownFile(t5.FilePath, parsed, body)
		_, _ = st.Reload()
	}

	_, err = st.CreateTask(CreateTaskInput{
		ID:         "T-006",
		GoalID:     "G-002",
		ParentTask: "T-002",
		Title:      "实现 MCP 多层目标与子任务工具（update_goal / parent_task）",
		Priority:   "P1",
		CreatedBy:  "codex-backend",
		Assignee:   "codex-backend",
		Tags:       []string{"mcp", "hierarchy"},
	})
	if err != nil {
		return err
	}

	_, _ = st.PostComm(PostCommInput{
		TaskID:    "T-002",
		GoalID:    "G-002",
		FromAgent: "codex-backend",
		ToAgent:   "pi-frontend",
		Kind:      model.CommHandoff,
		Body:      "存储层协议已定稿（T-001 已完成），请前端基于 `/api/v1/board` 与 `/api/v1/graph/timeline` 对接渲染。",
	})

	_, _ = st.SaveArchitecture(SaveArchitectureInput{
		ID:    "architecture",
		Title: "系统架构设计",
		Nodes: map[string]model.ArchNodeBinding{
			"yaml_parser": {Label: "YAML Frontmatter 解析与原子存储", Tasks: []string{"T-001"}},
			"mcp_layer":   {Label: "MCP Server 与自动认领引擎", Goals: []string{"G-002"}},
			"web_ui":      {Label: "Web 极客看板与可视化 UI", Goals: []string{"G-003"}},
			"release_hub": {Label: "分支合并与端到端验收", Goals: []string{"G-004"}},
		},
		Mermaid: "flowchart TB\n  web_ui[\"Web 极客看板与可视化 UI\"] --> mcp_layer[\"MCP Server 与自动认领引擎\"]\n  mcp_layer --> yaml_parser[\"YAML Frontmatter 解析与原子存储\"]\n  mcp_layer --> release_hub[\"分支合并与端到端验收\"]\n  web_ui --> release_hub",
	})

	return nil
}
