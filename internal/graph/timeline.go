package graph

import (
	"sort"

	"github.com/Vangalle/Project-Board/internal/model"
)

// TimelineBranch represents a parallel timeline lane (like Marvel's Sacred Timeline & multiverse branches).
type TimelineBranch struct {
	Name      string `json:"name"`
	LaneIndex int    `json:"lane_index"`
	IsMain    bool   `json:"is_main"`
	Color     string `json:"color"`
	GoalCount int    `json:"goal_count"`
}

// TimelineTaskSummary is a compact task badge attached to a timeline goal node.
type TimelineTaskSummary struct {
	ID              string           `json:"id"`
	Title           string           `json:"title"`
	ParentTask      string           `json:"parent_task,omitempty"`
	Depth           int              `json:"depth,omitempty"`
	SubtaskCount    int              `json:"subtask_count,omitempty"`
	EffectiveStatus model.TaskStatus `json:"effective_status"`
	StatusLabelZH   string           `json:"status_label_zh"`
	Assignee        string           `json:"assignee,omitempty"`
	Priority        string           `json:"priority,omitempty"`
	IsAutoStalled   bool             `json:"is_auto_stalled,omitempty"`
	CommitsCount    int              `json:"commits_count"`
}

// TimelineNode represents a sub-goal placed on the Marvel-style timeline DAG.
type TimelineNode struct {
	ID             string                `json:"id"`
	Title          string                `json:"title"`
	Status         model.GoalStatus      `json:"status"`
	Era            string                `json:"era,omitempty"`
	Branch         string                `json:"branch"`
	ParentGoal     string                `json:"parent_goal,omitempty"`
	ChildGoalIDs   []string              `json:"child_goal_ids,omitempty"`
	Depth          int                   `json:"depth,omitempty"`
	LaneIndex      int                   `json:"lane_index"`
	Step           int                   `json:"step"`          // Topological X-coordinate (0, 1, 2...)
	TopologyRole   string                `json:"topology_role"` // "origin" | "continuation" | "fork" | "merge"
	OwnerAgent     string                `json:"owner_agent,omitempty"`
	InheritsFrom   []string              `json:"inherits_from,omitempty"`
	Progress       model.GoalProgress    `json:"progress"`
	Tasks          []TimelineTaskSummary `json:"tasks"`
}

// TimelineEdge connects a predecessor sub-goal to an inheriting sub-goal.
type TimelineEdge struct {
	ID         string `json:"id"`
	FromGoalID string `json:"from_goal_id"`
	ToGoalID   string `json:"to_goal_id"`
	FromBranch string `json:"from_branch"`
	ToBranch   string `json:"to_branch"`
	FromLane   int    `json:"from_lane"`
	ToLane     int    `json:"to_lane"`
	EdgeType   string `json:"edge_type"` // "mainline" | "branch_fork" | "branch_merge" | "same_branch" | "cross_branch"
}

// TimelineGraph is the Marvel-style branching/merging timeline payload for Requirement 8.
type TimelineGraph struct {
	Version    int64            `json:"version"`
	ProjectID  string           `json:"project_id"`
	ProjectTitle string         `json:"project_title"`
	HasCycle   bool             `json:"has_cycle"`
	MaxStep    int              `json:"max_step"`
	Branches   []TimelineBranch `json:"branches"`
	Eras       []string         `json:"eras"`
	Nodes      []TimelineNode   `json:"nodes"`
	Edges      []TimelineEdge   `json:"edges"`
}

var branchPalette = []string{
	"#6366f1", // main (Sacred Timeline - Indigo)
	"#10b981", // branch 1 - Emerald
	"#f59e0b", // branch 2 - Amber
	"#ec4899", // branch 3 - Pink
	"#06b6d4", // branch 4 - Cyan
	"#8b5cf6", // branch 5 - Violet
	"#ef4444", // branch 6 - Red
}

// BuildTimeline computes a Marvel-style branching & merging timeline DAG from goal inherits_from relations.
func BuildTimeline(snap model.BoardSnapshot) TimelineGraph {
	// Group tasks by goal and order hierarchically (parent task followed by child subtasks)
	rawByGoal := make(map[string][]model.Task)
	for _, t := range snap.Tasks {
		rawByGoal[t.GoalID] = append(rawByGoal[t.GoalID], t)
	}
	tasksByGoal := make(map[string][]TimelineTaskSummary, len(rawByGoal))
	for gid, list := range rawByGoal {
		ordered := orderTasksHierarchically(list)
		summaries := make([]TimelineTaskSummary, 0, len(ordered))
		for _, t := range ordered {
			summaries = append(summaries, TimelineTaskSummary{
				ID:              t.ID,
				Title:           t.Title,
				ParentTask:      t.ParentTask,
				Depth:           t.Depth,
				SubtaskCount:    t.SubtaskCount,
				EffectiveStatus: t.EffectiveStatus,
				StatusLabelZH:   t.StatusLabelZH,
				Assignee:        t.Assignee,
				Priority:        t.Priority,
				IsAutoStalled:   t.IsAutoStalled,
				CommitsCount:    len(t.GitCommits),
			})
		}
		tasksByGoal[gid] = summaries
	}

	goalMap := make(map[string]model.Goal, len(snap.Goals))
	childGoalIDs := make(map[string][]string)
	for _, g := range snap.Goals {
		goalMap[g.ID] = g
	}
	for _, g := range snap.Goals {
		if g.ParentGoal != "" && g.ParentGoal != g.ID {
			if _, ok := goalMap[g.ParentGoal]; ok {
				childGoalIDs[g.ParentGoal] = append(childGoalIDs[g.ParentGoal], g.ID)
			}
		}
	}

	// 1. Assign deterministic lane indices: "main" is always Lane 0.
	laneByBranch := map[string]int{"main": 0}
	branchOrder := []string{"main"}
	branchCounts := map[string]int{}

	for _, g := range snap.Goals {
		br := g.TimelineBranch
		if br == "" {
			br = "main"
		}
		branchCounts[br]++
		if _, ok := laneByBranch[br]; !ok {
			laneByBranch[br] = len(branchOrder)
			branchOrder = append(branchOrder, br)
		}
	}

	branches := []TimelineBranch{}
	for _, br := range branchOrder {
		if branchCounts[br] == 0 && br != "main" {
			continue
		}
		idx := laneByBranch[br]
		branches = append(branches, TimelineBranch{
			Name:      br,
			LaneIndex: idx,
			IsMain:    br == "main",
			Color:     branchPalette[idx%len(branchPalette)],
			GoalCount: branchCounts[br],
		})
	}

	// 2. Topological longest-path step calculation (Kahn's algorithm)
	inDegree := make(map[string]int, len(snap.Goals))
	dependents := make(map[string][]string, len(snap.Goals))
	step := make(map[string]int, len(snap.Goals))

	for _, g := range snap.Goals {
		inDegree[g.ID] = 0
	}
	for _, g := range snap.Goals {
		for _, prev := range g.InheritsFrom {
			if _, ok := goalMap[prev]; ok && prev != g.ID {
				inDegree[g.ID]++
				dependents[prev] = append(dependents[prev], g.ID)
			}
		}
	}

	var queue []string
	for _, g := range snap.Goals {
		if inDegree[g.ID] == 0 {
			queue = append(queue, g.ID)
			step[g.ID] = 0
		}
	}

	processed := 0
	for len(queue) > 0 {
		curr := queue[0]
		queue = queue[1:]
		processed++

		for _, next := range dependents[curr] {
			if step[curr]+1 > step[next] {
				step[next] = step[curr] + 1
			}
			inDegree[next]--
			if inDegree[next] == 0 {
				queue = append(queue, next)
			}
		}
	}

	hasCycle := processed < len(snap.Goals)
	// Fallback step for any nodes involved in a cycle
	if hasCycle {
		for _, g := range snap.Goals {
			if inDegree[g.ID] > 0 {
				maxPrev := 0
				for _, prev := range g.InheritsFrom {
					if step[prev]+1 > maxPrev {
						maxPrev = step[prev] + 1
					}
				}
				step[g.ID] = maxPrev
			}
		}
	}

	// 3. Build nodes, eras, and edges
	maxStep := 0
	eraSeen := make(map[string]bool)
	eras := []string{}
	nodes := make([]TimelineNode, 0, len(snap.Goals))

	for _, g := range snap.Goals {
		br := g.TimelineBranch
		if br == "" {
			br = "main"
		}
		st := step[g.ID]
		if st > maxStep {
			maxStep = st
		}
		if g.Era != "" && !eraSeen[g.Era] {
			eraSeen[g.Era] = true
			eras = append(eras, g.Era)
		}

		// Determine Marvel timeline role
		validPreds := make([]model.Goal, 0, len(g.InheritsFrom))
		for _, prevID := range g.InheritsFrom {
			if pg, ok := goalMap[prevID]; ok && prevID != g.ID {
				validPreds = append(validPreds, pg)
			}
		}
		role := "origin"
		if len(validPreds) >= 2 {
			role = "merge"
		} else if len(validPreds) == 1 {
			prevBr := validPreds[0].TimelineBranch
			if prevBr == "" {
				prevBr = "main"
			}
			if prevBr != br {
				role = "fork"
			} else {
				role = "continuation"
			}
		}

		nodeTasks := tasksByGoal[g.ID]
		if nodeTasks == nil {
			nodeTasks = []TimelineTaskSummary{}
		}
		nodes = append(nodes, TimelineNode{
			ID:           g.ID,
			Title:        g.Title,
			Status:       g.Status,
			Era:          g.Era,
			Branch:       br,
			ParentGoal:   g.ParentGoal,
			ChildGoalIDs: childGoalIDs[g.ID],
			Depth:        g.Depth,
			LaneIndex:    laneByBranch[br],
			Step:         st,
			TopologyRole: role,
			OwnerAgent:   g.OwnerAgent,
			InheritsFrom: g.InheritsFrom,
			Progress:     g.Progress,
			Tasks:        nodeTasks,
		})
	}

	sort.Slice(nodes, func(i, j int) bool {
		if nodes[i].Step != nodes[j].Step {
			return nodes[i].Step < nodes[j].Step
		}
		if nodes[i].LaneIndex != nodes[j].LaneIndex {
			return nodes[i].LaneIndex < nodes[j].LaneIndex
		}
		return nodes[i].ID < nodes[j].ID
	})

	edges := []TimelineEdge{}
	for _, g := range snap.Goals {
		toBr := g.TimelineBranch
		if toBr == "" {
			toBr = "main"
		}
		toLane := laneByBranch[toBr]

		for _, prevID := range g.InheritsFrom {
			pg, ok := goalMap[prevID]
			if !ok || prevID == g.ID {
				continue
			}
			fromBr := pg.TimelineBranch
			if fromBr == "" {
				fromBr = "main"
			}
			fromLane := laneByBranch[fromBr]

			edgeType := "same_branch"
			switch {
			case fromBr == "main" && toBr == "main":
				edgeType = "mainline"
			case fromBr != toBr && toBr == "main":
				edgeType = "branch_merge"
			case fromBr != toBr && fromBr == "main":
				edgeType = "branch_fork"
			case fromBr != toBr:
				edgeType = "cross_branch"
			}

			edges = append(edges, TimelineEdge{
				ID:         prevID + "->" + g.ID,
				FromGoalID: prevID,
				ToGoalID:   g.ID,
				FromBranch: fromBr,
				ToBranch:   toBr,
				FromLane:   fromLane,
				ToLane:     toLane,
				EdgeType:   edgeType,
			})
		}
	}

	return TimelineGraph{
		Version:      snap.Version,
		ProjectID:    snap.Project.ID,
		ProjectTitle: snap.Project.Title,
		HasCycle:     hasCycle,
		MaxStep:      maxStep,
		Branches:     branches,
		Eras:         eras,
		Nodes:        nodes,
		Edges:        edges,
	}
}

func orderTasksHierarchically(tasks []model.Task) []model.Task {
	byID := make(map[string]model.Task, len(tasks))
	children := make(map[string][]model.Task)
	var roots []model.Task
	for _, t := range tasks {
		byID[t.ID] = t
	}
	for _, t := range tasks {
		if t.ParentTask != "" && t.ParentTask != t.ID {
			if _, ok := byID[t.ParentTask]; ok {
				children[t.ParentTask] = append(children[t.ParentTask], t)
				continue
			}
		}
		roots = append(roots, t)
	}
	out := make([]model.Task, 0, len(tasks))
	visited := make(map[string]bool, len(tasks))
	var walk func(t model.Task)
	walk = func(t model.Task) {
		if visited[t.ID] {
			return
		}
		visited[t.ID] = true
		out = append(out, t)
		for _, ch := range children[t.ID] {
			walk(ch)
		}
	}
	for _, r := range roots {
		walk(r)
	}
	for _, t := range tasks {
		walk(t)
	}
	return out
}
