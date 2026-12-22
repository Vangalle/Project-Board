package graph

import (
	"math"

	"github.com/Vangalle/Project-Board/internal/model"
)

// TreeNode represents a node in the Project -> Sub-Goal -> Task hierarchical tree.
type TreeNode struct {
	ID              string              `json:"id"`
	Kind            string              `json:"kind"` // "project" | "goal" | "task"
	Title           string              `json:"title"`
	Status          string              `json:"status"`
	StatusLabelZH   string              `json:"status_label_zh,omitempty"`
	Assignee        string              `json:"assignee,omitempty"`
	Priority        string              `json:"priority,omitempty"`
	TimelineBranch  string              `json:"timeline_branch,omitempty"`
	Era             string              `json:"era,omitempty"`
	IsAutoStalled   bool                `json:"is_auto_stalled,omitempty"`
	StalledHours    float64             `json:"stalled_hours,omitempty"`
	CodeFilesCount  int                 `json:"code_files_count,omitempty"`
	GitCommitsCount int                 `json:"git_commits_count,omitempty"`
	Progress        *model.GoalProgress `json:"progress,omitempty"`
	Children        []TreeNode          `json:"children,omitempty"`
}

// TreeGraph is the complete hierarchical tree payload for Requirement 8.
type TreeGraph struct {
	Version int64    `json:"version"`
	Root    TreeNode `json:"root"`
}

// BuildTree constructs a hierarchical tree: Project -> Sub-Goals (nested via parent_goal) -> Tasks.
func BuildTree(snap model.BoardSnapshot) TreeGraph {
	tasksByGoal := make(map[string][]model.Task)
	for _, t := range snap.Tasks {
		tasksByGoal[t.GoalID] = append(tasksByGoal[t.GoalID], t)
	}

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

	visited := make(map[string]bool)
	var buildGoalNode func(g model.Goal) (TreeNode, []model.Task)
	buildGoalNode = func(g model.Goal) (TreeNode, []model.Task) {
		visited[g.ID] = true
		allTasks := append([]model.Task{}, tasksByGoal[g.ID]...)

		node := TreeNode{
			ID:             g.ID,
			Kind:           "goal",
			Title:          g.Title,
			Status:         string(g.Status),
			Assignee:       g.OwnerAgent,
			TimelineBranch: g.TimelineBranch,
			Era:            g.Era,
		}

		// Recurse child goals first
		for _, cg := range childrenGoals[g.ID] {
			if visited[cg.ID] {
				continue
			}
			childNode, childTasks := buildGoalNode(cg)
			node.Children = append(node.Children, childNode)
			allTasks = append(allTasks, childTasks...)
		}

		// Direct task leaves
		for _, t := range tasksByGoal[g.ID] {
			node.Children = append(node.Children, taskToTreeNode(t))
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
		Progress: &rootProg,
	}

	for _, g := range rootGoals {
		if visited[g.ID] {
			continue
		}
		gn, _ := buildGoalNode(g)
		root.Children = append(root.Children, gn)
	}

	// Include any goals caught in a parent_goal cycle so nothing disappears
	for _, g := range snap.Goals {
		if !visited[g.ID] {
			gn, _ := buildGoalNode(g)
			root.Children = append(root.Children, gn)
		}
	}

	// Include orphan tasks not linked to any valid goal
	var orphans []TreeNode
	for _, t := range snap.Tasks {
		if t.GoalID == "" {
			orphans = append(orphans, taskToTreeNode(t))
		} else if _, ok := goalMap[t.GoalID]; !ok {
			orphans = append(orphans, taskToTreeNode(t))
		}
	}
	if len(orphans) > 0 {
		orphanProg := model.GoalProgress{Total: len(orphans), ByStatus: map[model.TaskStatus]int{}}
		completed := 0
		for _, on := range orphans {
			st := model.TaskStatus(on.Status)
			orphanProg.ByStatus[st]++
			if st == model.StatusCompleted {
				completed++
			}
		}
		orphanProg.Completed = completed
		if orphanProg.Total > 0 {
			orphanProg.Percent = math.Round(float64(completed)/float64(orphanProg.Total)*1000) / 10
		}
		root.Children = append(root.Children, TreeNode{
			ID:       "_orphan",
			Kind:     "goal",
			Title:    "未归属分目标",
			Status:   "active",
			Progress: &orphanProg,
			Children: orphans,
		})
	}

	return TreeGraph{
		Version: snap.Version,
		Root:    root,
	}
}

func taskToTreeNode(t model.Task) TreeNode {
	return TreeNode{
		ID:              t.ID,
		Kind:            "task",
		Title:           t.Title,
		Status:          string(t.EffectiveStatus),
		StatusLabelZH:   t.StatusLabelZH,
		Assignee:        t.Assignee,
		Priority:        t.Priority,
		IsAutoStalled:   t.IsAutoStalled,
		StalledHours:    t.StalledHours,
		CodeFilesCount:  len(t.CodeFiles),
		GitCommitsCount: len(t.GitCommits),
	}
}
