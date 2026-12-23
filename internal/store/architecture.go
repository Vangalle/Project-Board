package store

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/protocol"
)

var mermaidFenceRegex = regexp.MustCompile("(?s)```\\s*mermaid[^\\n]*\\n(.*?)\\n```")

// ExtractMermaidBlock extracts the first ```mermaid ... ``` block from a Markdown body.
// If no fenced block exists and the body begins with a Mermaid diagram header, it returns the trimmed body.
func ExtractMermaidBlock(body string) string {
	normalized := strings.ReplaceAll(body, "\r\n", "\n")
	if m := mermaidFenceRegex.FindStringSubmatch(normalized); len(m) >= 2 {
		return strings.TrimSpace(m[1])
	}
	trimmed := strings.TrimSpace(normalized)
	mermaidStarts := []string{
		"flowchart", "graph ", "graph\n", "sequenceDiagram", "stateDiagram",
		"classDiagram", "erDiagram", "C4Context", "C4Container", "C4Component",
		"mindmap", "architecture-beta", "block-beta",
	}
	for _, prefix := range mermaidStarts {
		if strings.HasPrefix(trimmed, prefix) {
			return trimmed
		}
	}
	return ""
}

// loadArchitectures reads .pboard/architecture.md (primary) and any .pboard/architectures/*.md files.
func loadArchitectures(boardDir string) ([]model.ArchitectureDoc, []model.ValidationIssue) {
	docs := []model.ArchitectureDoc{}
	var issues []model.ValidationIssue
	seenID := make(map[string]bool)

	loadOne := func(fp string, defaultID string, defaultOrder int) {
		info, err := os.Stat(fp)
		if err != nil || info.IsDir() {
			return
		}
		doc, body, err := protocol.ParseMarkdownFile[model.ArchitectureDoc](fp)
		if err != nil {
			// Fallback: if user dropped a plain markdown file with a mermaid block and no frontmatter,
			// still render it gracefully while reporting a warning.
			if raw, rErr := os.ReadFile(fp); rErr == nil {
				mmd := ExtractMermaidBlock(string(raw))
				if mmd != "" {
					doc = model.ArchitectureDoc{
						ID:       defaultID,
						Title:    defaultID,
						Order:    defaultOrder,
						Body:     strings.TrimSpace(string(raw)),
						Mermaid:  mmd,
						FilePath: fp,
					}
					if !seenID[doc.ID] {
						seenID[doc.ID] = true
						docs = append(docs, doc)
					}
					return
				}
			}
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     fp,
				Message:  err.Error(),
			})
			return
		}
		if doc.ID == "" {
			doc.ID = defaultID
		}
		if doc.Title == "" {
			doc.Title = doc.ID
		}
		if doc.Order == 0 {
			doc.Order = defaultOrder
		}
		doc.Body = body
		doc.Mermaid = ExtractMermaidBlock(body)
		doc.FilePath = fp
		if seenID[doc.ID] {
			issues = append(issues, model.ValidationIssue{
				Severity: "warning",
				File:     fp,
				Field:    "id",
				Message:  fmt.Sprintf("duplicate architecture id %q", doc.ID),
			})
		}
		seenID[doc.ID] = true
		docs = append(docs, doc)
	}

	// 1. Primary single-file convention: .pboard/architecture.md
	loadOne(filepath.Join(boardDir, "architecture.md"), "architecture", 1)

	// 2. Optional multi-diagram directory: .pboard/architectures/*.md
	archDir := filepath.Join(boardDir, "architectures")
	if entries, err := os.ReadDir(archDir); err == nil {
		idx := 2
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			baseID := strings.TrimSuffix(e.Name(), ".md")
			loadOne(filepath.Join(archDir, e.Name()), baseID, idx)
			idx++
		}
	}

	sort.Slice(docs, func(i, j int) bool {
		if docs[i].Order != docs[j].Order {
			return docs[i].Order < docs[j].Order
		}
		return docs[i].ID < docs[j].ID
	})
	return docs, issues
}

// enrichArchitectures resolves live development status and progress for every bound Mermaid node
// by merging both directions:
//   1. Explicit bindings in architecture.md frontmatter (`nodes.<node_id>.goals` / `tasks`)
//   2. Entity-side `arch_nodes: [...]` fields on Goals (`goals/*.md`) and Tasks (`tasks/*.md`)
func enrichArchitectures(archs []model.ArchitectureDoc, goals []model.Goal, tasks []model.Task) {
	goalMap := make(map[string]model.Goal, len(goals))
	for _, g := range goals {
		goalMap[g.ID] = g
	}
	taskMap := make(map[string]model.Task, len(tasks))
	tasksByGoal := make(map[string][]model.Task)
	for _, t := range tasks {
		taskMap[t.ID] = t
		tasksByGoal[t.GoalID] = append(tasksByGoal[t.GoalID], t)
	}

	// Reverse index from entity-side arch_nodes field
	goalsByNode := make(map[string][]string)
	for _, g := range goals {
		for _, nid := range g.ArchNodes {
			nid = strings.TrimSpace(nid)
			if nid != "" {
				goalsByNode[nid] = appendUniqueString(goalsByNode[nid], g.ID)
			}
		}
	}
	tasksByNode := make(map[string][]string)
	for _, t := range tasks {
		for _, nid := range t.ArchNodes {
			nid = strings.TrimSpace(nid)
			if nid != "" {
				tasksByNode[nid] = appendUniqueString(tasksByNode[nid], t.ID)
			}
		}
	}

	for i := range archs {
		arch := &archs[i]
		states := make(map[string]model.ArchNodeState)

		// Collect all node IDs relevant to this diagram:
		//   - all explicitly declared keys in arch.Nodes
		//   - any entity-side arch_nodes ID that appears as a token in arch.Mermaid (or if arch.Nodes is empty, all entity-side arch_nodes)
		nodeIDs := make(map[string]bool)
		for nid := range arch.Nodes {
			if strings.TrimSpace(nid) != "" {
				nodeIDs[strings.TrimSpace(nid)] = true
			}
		}
		for nid := range goalsByNode {
			if mermaidContainsNode(arch.Mermaid, nid) {
				nodeIDs[nid] = true
			}
		}
		for nid := range tasksByNode {
			if mermaidContainsNode(arch.Mermaid, nid) {
				nodeIDs[nid] = true
			}
		}

		var summary model.ArchSummary
		for nid := range nodeIDs {
			binding := arch.Nodes[nid]
			linkedGoalIDs := []string{}
			for _, gid := range binding.Goals {
				if g := strings.TrimSpace(gid); g != "" {
					linkedGoalIDs = appendUniqueString(linkedGoalIDs, g)
				}
			}
			for _, gid := range goalsByNode[nid] {
				linkedGoalIDs = appendUniqueString(linkedGoalIDs, gid)
			}

			// Collect deduplicated tasks from:
			//  - explicit binding.Tasks
			//  - task.ArchNodes reverse bindings
			//  - all tasks belonging to linked Goals (including descendant sub-goals!)
			resolvedTaskMap := make(map[string]model.Task)
			resolvedTaskIDs := []string{}
			addTask := func(tk model.Task) {
				if _, exists := resolvedTaskMap[tk.ID]; !exists {
					resolvedTaskMap[tk.ID] = tk
					resolvedTaskIDs = append(resolvedTaskIDs, tk.ID)
				}
			}

			for _, tid := range binding.Tasks {
				if tk, ok := taskMap[strings.TrimSpace(tid)]; ok {
					addTask(tk)
				}
			}
			for _, tid := range tasksByNode[nid] {
				if tk, ok := taskMap[tid]; ok {
					addTask(tk)
				}
			}
			for _, gid := range linkedGoalIDs {
				subtree := collectGoalSubtreeIDs(goals, gid)
				for subGID := range subtree {
					for _, tk := range tasksByGoal[subGID] {
						addTask(tk)
					}
				}
			}
			sort.Strings(resolvedTaskIDs)

			resolvedTasks := make([]model.Task, 0, len(resolvedTaskIDs))
			for _, tid := range resolvedTaskIDs {
				resolvedTasks = append(resolvedTasks, resolvedTaskMap[tid])
			}
			prog := model.ComputeGoalProgress(resolvedTasks)

			status := resolveArchNodeStatus(prog, linkedGoalIDs, goalMap)
			label := strings.TrimSpace(binding.Label)
			if label == "" {
				label = nid
			}

			states[nid] = model.ArchNodeState{
				NodeID:   nid,
				Label:    label,
				Status:   status,
				Progress: prog,
				GoalIDs:  linkedGoalIDs,
				TaskIDs:  resolvedTaskIDs,
			}

			summary.TotalNodes++
			switch status {
			case model.StatusCompleted:
				summary.CompletedNodes++
			case model.StatusInProgress:
				summary.InProgressNodes++
			case model.StatusAssigned:
				summary.AssignedNodes++
			case model.StatusStalled:
				summary.StalledNodes++
			default:
				summary.UnassignedNodes++
			}
		}

		if summary.TotalNodes > 0 {
			summary.Percent = math.Round(float64(summary.CompletedNodes)/float64(summary.TotalNodes)*1000) / 10
		}
		arch.NodeStates = states
		arch.Summary = summary
	}
}

func resolveArchNodeStatus(prog model.GoalProgress, goalIDs []string, goalMap map[string]model.Goal) model.TaskStatus {
	if prog.Total > 0 {
		if prog.Completed == prog.Total {
			return model.StatusCompleted
		}
		if prog.Stalled > 0 {
			return model.StatusStalled
		}
		if prog.InProgress > 0 || prog.Completed > 0 {
			return model.StatusInProgress
		}
		if prog.Assigned > 0 {
			return model.StatusAssigned
		}
		return model.StatusUnassigned
	}
	if len(goalIDs) > 0 {
		allCompleted := true
		anyActive := false
		for _, gid := range goalIDs {
			g, ok := goalMap[gid]
			if !ok {
				allCompleted = false
				continue
			}
			if g.Status != model.GoalCompleted {
				allCompleted = false
			}
			if g.Status == model.GoalActive {
				anyActive = true
			}
		}
		if allCompleted {
			return model.StatusCompleted
		}
		if anyActive {
			return model.StatusInProgress
		}
	}
	return model.StatusUnassigned
}

// mermaidContainsNode checks whether nodeID appears as a standalone identifier token inside Mermaid source.
func mermaidContainsNode(mermaid, nodeID string) bool {
	if mermaid == "" || nodeID == "" {
		return false
	}
	idx := 0
	for {
		pos := strings.Index(mermaid[idx:], nodeID)
		if pos == -1 {
			return false
		}
		start := idx + pos
		end := start + len(nodeID)
		leftOK := start == 0 || !isIdentChar(mermaid[start-1])
		rightOK := end == len(mermaid) || !isIdentChar(mermaid[end])
		if leftOK && rightOK {
			return true
		}
		idx = start + 1
	}
}

func isIdentChar(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_' || b == '-'
}

// SaveArchitectureInput creates or updates an architecture diagram Markdown document.
type SaveArchitectureInput struct {
	ID      string                           `json:"id,omitempty"`
	Title   string                           `json:"title"`
	Order   int                              `json:"order,omitempty"`
	Nodes   map[string]model.ArchNodeBinding `json:"nodes,omitempty"`
	Body    string                           `json:"body,omitempty"`
	Mermaid string                           `json:"mermaid,omitempty"` // Convenience: if Body is empty, wraps Mermaid in a ```mermaid``` fence
}

// SaveArchitecture writes an architecture diagram file (.pboard/architecture.md or .pboard/architectures/<id>.md).
func (s *Store) SaveArchitecture(in SaveArchitectureInput) (model.ArchitectureDoc, error) {
	title := strings.TrimSpace(in.Title)
	if title == "" {
		return model.ArchitectureDoc{}, fmt.Errorf("%w: architecture title is required", ErrInvalidInput)
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	id := strings.TrimSpace(in.ID)
	if id == "" {
		if len(snap.Architectures) == 0 {
			id = "architecture"
		} else {
			id = sanitizeSlug(title)
			if id == "" {
				id = fmt.Sprintf("arch-%d", len(snap.Architectures)+1)
			}
		}
	}
	if err := validateEntityID(id); err != nil {
		return model.ArchitectureDoc{}, err
	}

	// Determine target file path: update existing file if ID matches, else write .pboard/architecture.md (for primary) or .pboard/architectures/<id>.md
	var targetPath string
	for _, existing := range snap.Architectures {
		if existing.ID == id {
			targetPath = existing.FilePath
			break
		}
	}
	if targetPath == "" {
		primaryPath := filepath.Join(snap.Project.ResolvedBoard, "architecture.md")
		if id == "architecture" || (len(snap.Architectures) == 0) {
			targetPath = primaryPath
		} else {
			targetPath = filepath.Join(snap.Project.ResolvedBoard, "architectures", id+".md")
		}
	}

	body := strings.TrimSpace(in.Body)
	if body == "" && strings.TrimSpace(in.Mermaid) != "" {
		body = fmt.Sprintf("```mermaid\n%s\n```", strings.TrimSpace(in.Mermaid))
	}
	if body == "" {
		body = "```mermaid\nflowchart LR\n  A[\"模块 A\"] --> B[\"模块 B\"]\n```"
	}

	order := in.Order
	if order == 0 {
		order = 1
		for _, a := range snap.Architectures {
			if a.ID == id {
				order = a.Order
				break
			}
			if a.Order >= order {
				order = a.Order + 1
			}
		}
	}

	doc := model.ArchitectureDoc{
		ID:        id,
		Title:     title,
		Order:     order,
		Nodes:     in.Nodes,
		UpdatedAt: s.now().UTC().Truncate(time.Second),
	}

	if err := protocol.WriteMarkdownFile(targetPath, doc, body); err != nil {
		return model.ArchitectureDoc{}, err
	}

	newSnap, err := s.reload(false)
	if err != nil {
		return model.ArchitectureDoc{}, err
	}
	var saved model.ArchitectureDoc
	for _, a := range newSnap.Architectures {
		if a.ID == id {
			saved = a
			break
		}
	}
	s.emit(ChangeEvent{
		Type:     EventArchUpdated,
		Version:  newSnap.Version,
		EntityID: id,
		Payload:  saved,
	})
	return saved, nil
}

// DeleteArchitecture deletes an architecture markdown document by ID.
func (s *Store) DeleteArchitecture(id string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	snap := s.Snapshot()
	var targetPath string
	for _, a := range snap.Architectures {
		if a.ID == id {
			targetPath = a.FilePath
			break
		}
	}
	if targetPath == "" {
		return fmt.Errorf("%w: architecture %s", ErrNotFound, id)
	}
	if err := os.Remove(targetPath); err != nil {
		return err
	}
	newSnap, err := s.reload(false)
	if err != nil {
		return err
	}
	s.emit(ChangeEvent{
		Type:     EventArchUpdated,
		Version:  newSnap.Version,
		EntityID: id,
	})
	return nil
}
