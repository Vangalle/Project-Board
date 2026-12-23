package graph

import (
	"github.com/Vangalle/Project-Board/internal/model"
)

// TreeNode represents a node in the Project -> Goal -> Sub-Goal -> Task -> Sub-Task hierarchical tree.
type TreeNode struct {
	ID              string              `json:"id"`
	Kind            string              `json:"kind"` // "project" | "goal" | "task"
	Title           string              `json:"title"`
	Status          string              `json:"status"`
	StatusLabelZH   string              `json:"status_label_zh,omitempty"`
	GoalID          string              `json:"goal_id,omitempty"`
	ParentID        string              `json:"parent_id,omitempty"`
	Depth           int                 `json:"depth,omitempty"`
	Assignee        string              `json:"assignee,omitempty"`
	Priority        string              `json:"priority,omitempty"`
	TimelineBranch  string              `json:"timeline_branch,omitempty"`
	Era             string              `json:"era,omitempty"`
	IsAutoStalled   bool                `json:"is_auto_stalled,omitempty"`
	StalledHours    float64             `json:"stalled_hours,omitempty"`
	CodeFilesCount  int                 `json:"code_files_count,omitempty"`
	GitCommitsCount int                 `json:"git_commits_count,omitempty"`
	Progress        *model.GoalProgress `json:"progress,omitempty"`
	SubtaskProgress *model.GoalProgress `json:"subtask_progress,omitempty"`
	Children        []TreeNode          `json:"children,omitempty"`
}

// TreeGraph is the complete hierarchical tree payload for Requirement 8.
type TreeGraph struct {
	Version int64    `json:"version"`
	Root    TreeNode `json:"root"`
}

// BuildTree constructs an arbitrary-depth hierarchical tree:
// Project -> Sub-Goals (nested via parent_goal) -> Tasks (nested via parent_task).
func BuildTree(snap model.BoardSnapshot) TreeGraph {
	taskMap := make(map[string]model.Task, len(snap.Tasks))
	childTasks := make(map[string][]model.Task)
	rootTasksByGoal := make(map[string][]model.Task)
	var orphanRootTasks []model.Task

	goalMap := make(map[string]model.Goal, len(snap.Goals))
	childrenGoals := make(map[string][]model.Goal)
	var rootGoals []model.Goal

	for _, g := range snap.Goals {
		goalMap[g.ID] = g
	}
	for _, g := range snap.Goals {
		if g.ParentGoal != "" && g.ParentGoal != g.ID {
			if _, ok := goalMap[g.ParentGoal]; ok {
				childrenGoals[g.ParentGoal] = append(childrenGoals[g.ParentGoal], g)
				continue
			}
		}
		rootGoals = append(rootGoals, g)
	}

	for _, t := range snap.Tasks {
		taskMap[t.ID] = t
	}
	for _, t := range snap.Tasks {
		if t.ParentTask != "" && t.ParentTask != t.ID {
			if _, ok := taskMap[t.ParentTask]; ok {
				childTasks[t.ParentTask] = append(childTasks[t.ParentTask], t)
				continue
			}
		}
		if t.GoalID != "" {
			if _, ok := goalMap[t.GoalID]; ok {
				rootTasksByGoal[t.GoalID] = append(rootTasksByGoal[t.GoalID], t)
				continue
			}
		}
		orphanRootTasks = append(orphanRootTasks, t)
	}

	visitedTasks := make(map[string]bool, len(snap.Tasks))
	var buildTaskNode func(t model.Task, depth int) (TreeNode, []model.Task)
	buildTaskNode = func(t model.Task, depth int) (TreeNode, []model.Task) {
		visitedTasks[t.ID] = true
		node := taskToTreeNode(t, depth)
		subtree := []model.Task{t}
		var descendants []model.Task

		for _, ct := range childTasks[t.ID] {
			if visitedTasks[ct.ID] {
				continue
			}
			cn, cSub := buildTaskNode(ct, depth+1)
			node.Children = append(node.Children, cn)
			subtree = append(subtree, cSub...)
			descendants = append(descendants, cSub...)
		}
		if len(descendants) > 0 {
			sp := model.ComputeGoalProgress(descendants)
			node.SubtaskProgress = &sp
		}
		return node, subtree
	}

	visitedGoals := make(map[string]bool, len(snap.Goals))
	var buildGoalNode func(g model.Goal, depth int) (TreeNode, []model.Task)
	buildGoalNode = func(g model.Goal, depth int) (TreeNode, []model.Task) {
		visitedGoals[g.ID] = true
		var allTasks []model.Task

		node := TreeNode{
			ID:             g.ID,
			Kind:           "goal",
			Title:          g.Title,
			Status:         string(g.Status),
			GoalID:         g.ID,
			ParentID:       g.ParentGoal,
			Depth:          depth,
			Assignee:       g.OwnerAgent,
			TimelineBranch: g.TimelineBranch,
			Era:            g.Era,
		}

		// Recurse child goals first
		for _, cg := range childrenGoals[g.ID] {
			if visitedGoals[cg.ID] {
				continue
			}
			childNode, childTasksList := buildGoalNode(cg, depth+1)
			node.Children = append(node.Children, childNode)
			allTasks = append(allTasks, childTasksList...)
		}

		// Direct root tasks of this goal (each recursively nests its own sub-tasks)
		for _, t := range rootTasksByGoal[g.ID] {
			if visitedTasks[t.ID] {
				continue
			}
			tn, tSub := buildTaskNode(t, depth+1)
			node.Children = append(node.Children, tn)
			allTasks = append(allTasks, tSub...)
		}

		prog := model.ComputeGoalProgress(allTasks)
		node.Progress = &prog
		return node, allTasks
	}

	rootProg := model.ComputeGoalProgress(snap.Tasks)
	root := TreeNode{
		ID:       snap.Project.ID,
		Kind:     "project",
		Title:    snap.Project.Title,
		Status:   snap.Project.Status,
		Depth:    0,
		Progress: &rootProg,
	}

	for _, g := range rootGoals {
		if visitedGoals[g.ID] {
			continue
		}
		gn, _ := buildGoalNode(g, 1)
		root.Children = append(root.Children, gn)
	}

	// Include any goals caught in a parent_goal cycle so nothing disappears
	for _, g := range snap.Goals {
		if !visitedGoals[g.ID] {
			gn, _ := buildGoalNode(g, 1)
			root.Children = append(root.Children, gn)
		}
	}

	// Include any tasks caught in a parent_task cycle under their goal or orphan bucket
	var orphanNodes []TreeNode
	var orphanTasks []model.Task
	for _, t := range orphanRootTasks {
		if visitedTasks[t.ID] {
			continue
		}
		tn, tSub := buildTaskNode(t, 2)
		orphanNodes = append(orphanNodes, tn)
		orphanTasks = append(orphanTasks, tSub...)
	}
	for _, t := range snap.Tasks {
		if !visitedTasks[t.ID] {
			tn, tSub := buildTaskNode(t, 2)
			orphanNodes = append(orphanNodes, tn)
			orphanTasks = append(orphanTasks, tSub...)
		}
	}
	if len(orphanNodes) > 0 {
		orphanProg := model.ComputeGoalProgress(orphanTasks)
		root.Children = append(root.Children, TreeNode{
			ID:       "_orphan",
			Kind:     "goal",
			Title:    "未归属分目标",
			Status:   "active",
			Depth:    1,
			Progress: &orphanProg,
			Children: orphanNodes,
		})
	}

	return TreeGraph{
		Version: snap.Version,
		Root:    root,
	}
}

func taskToTreeNode(t model.Task, depth int) TreeNode {
	parentID := t.ParentTask
	if parentID == "" {
		parentID = t.GoalID
	}
	return TreeNode{
		ID:              t.ID,
		Kind:            "task",
		Title:           t.Title,
		Status:          string(t.EffectiveStatus),
		StatusLabelZH:   t.StatusLabelZH,
		GoalID:          t.GoalID,
		ParentID:        parentID,
		Depth:           depth,
		Assignee:        t.Assignee,
		Priority:        t.Priority,
		IsAutoStalled:   t.IsAutoStalled,
		StalledHours:    t.StalledHours,
		CodeFilesCount:  len(t.CodeFiles),
		GitCommitsCount: len(t.GitCommits),
	}
}
