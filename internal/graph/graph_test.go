package graph_test

import (
	"testing"

	"github.com/Vangalle/Project-Board/internal/graph"
	"github.com/Vangalle/Project-Board/internal/model"
)

func TestBuildTreeAndMarvelTimeline(t *testing.T) {
	snap := model.BoardSnapshot{
		Version: 1,
		Project: model.ProjectIndex{
			ID:     "proj-mcu",
			Title:  "Multiverse Project",
			Status: "active",
		},
		Goals: []model.Goal{
			{ID: "G-001", Title: "Origin Core", Status: model.GoalCompleted, Order: 1, TimelineBranch: "main", Era: "Phase 1"},
			{ID: "G-002", Title: "Backend Engine", Status: model.GoalActive, Order: 2, InheritsFrom: []string{"G-001"}, TimelineBranch: "main", Era: "Phase 2"},
			{ID: "G-003", Title: "UI Multiverse", Status: model.GoalActive, Order: 3, ParentGoal: "G-001", InheritsFrom: []string{"G-001"}, TimelineBranch: "timeline-ui", Era: "Phase 2"},
			{ID: "G-004", Title: "Endgame Merge", Status: model.GoalPlanned, Order: 4, InheritsFrom: []string{"G-002", "G-003"}, TimelineBranch: "main", Era: "Phase 3"},
		},
		Tasks: []model.Task{
			{ID: "T-001", GoalID: "G-001", Title: "Init", EffectiveStatus: model.StatusCompleted, StatusLabelZH: "已完成"},
			{ID: "T-002", GoalID: "G-002", Title: "API", EffectiveStatus: model.StatusInProgress, StatusLabelZH: "任务中"},
			{ID: "T-003", GoalID: "G-003", Title: "Canvas", EffectiveStatus: model.StatusStalled, StatusLabelZH: "已搁置", IsAutoStalled: true},
			{ID: "T-004", GoalID: "G-004", Title: "Launch", EffectiveStatus: model.StatusUnassigned, StatusLabelZH: "未分配"},
		},
	}

	// 1. Test Tree Graph
	tree := graph.BuildTree(snap)
	if tree.Root.Kind != "project" || tree.Root.Progress.Total != 4 || tree.Root.Progress.Completed != 1 {
		t.Fatalf("unexpected tree root: %+v", tree.Root)
	}
	// G-003 has ParentGoal G-001, so root should have 3 top-level goal children (G-001, G-002, G-004)
	if len(tree.Root.Children) != 3 {
		t.Fatalf("expected 3 top-level goals in tree, got %d", len(tree.Root.Children))
	}
	// G-001 should roll up its own T-001 plus child goal G-003's T-003 => total 2 tasks, 50%
	if tree.Root.Children[0].ID != "G-001" || tree.Root.Children[0].Progress.Total != 2 || tree.Root.Children[0].Progress.Percent != 50 {
		t.Fatalf("expected G-001 rollup total=2 percent=50, got %+v", tree.Root.Children[0].Progress)
	}

	// 2. Test Marvel Timeline DAG
	tl := graph.BuildTimeline(snap)
	if tl.HasCycle {
		t.Fatalf("expected acyclic timeline")
	}
	if tl.MaxStep != 2 {
		t.Fatalf("expected MaxStep=2 (G-001@0 -> G-002/G-003@1 -> G-004@2), got %d", tl.MaxStep)
	}
	if len(tl.Branches) != 2 || tl.Branches[0].Name != "main" || !tl.Branches[0].IsMain {
		t.Fatalf("expected main + timeline-ui branches, got %+v", tl.Branches)
	}

	roles := map[string]string{}
	steps := map[string]int{}
	for _, n := range tl.Nodes {
		roles[n.ID] = n.TopologyRole
		steps[n.ID] = n.Step
	}
	if roles["G-001"] != "origin" || roles["G-002"] != "continuation" || roles["G-003"] != "fork" || roles["G-004"] != "merge" {
		t.Fatalf("unexpected topology roles: %+v", roles)
	}
	if steps["G-001"] != 0 || steps["G-002"] != 1 || steps["G-003"] != 1 || steps["G-004"] != 2 {
		t.Fatalf("unexpected timeline steps: %+v", steps)
	}
	if len(tl.Edges) != 4 {
		t.Fatalf("expected 4 inheritance edges, got %d", len(tl.Edges))
	}
}

func TestMultiLevelGoalAndTaskBranchingTree(t *testing.T) {
	snap := model.BoardSnapshot{
		Version: 2,
		Project: model.ProjectIndex{
			ID:     "proj-deep",
			Title:  "Multi-Level Branching Project",
			Status: "active",
		},
		Goals: []model.Goal{
			{ID: "G-001", Title: "Level 1 Goal", Status: model.GoalActive, Order: 1, TimelineBranch: "main"},
			{ID: "G-002", Title: "Level 2 Sub-Goal", Status: model.GoalActive, Order: 2, ParentGoal: "G-001", TimelineBranch: "main"},
			{ID: "G-003", Title: "Level 3 Sub-Sub-Goal", Status: model.GoalActive, Order: 3, ParentGoal: "G-002", TimelineBranch: "sub-branch"},
		},
		Tasks: []model.Task{
			{ID: "T-001", GoalID: "G-003", Title: "Root Task", EffectiveStatus: model.StatusInProgress, Depth: 0, SubtaskCount: 1},
			{ID: "T-002", GoalID: "G-003", ParentTask: "T-001", Title: "Sub-Task L1", EffectiveStatus: model.StatusInProgress, Depth: 1, SubtaskCount: 2},
			{ID: "T-003", GoalID: "G-003", ParentTask: "T-002", Title: "Sub-Task L2a", EffectiveStatus: model.StatusCompleted, Depth: 2},
			{ID: "T-004", GoalID: "G-003", ParentTask: "T-002", Title: "Sub-Task L2b", EffectiveStatus: model.StatusUnassigned, Depth: 2},
		},
	}

	tree := graph.BuildTree(snap)
	// Project -> G-001 -> G-002 -> G-003 -> T-001 -> T-002 -> [T-003, T-004]
	if len(tree.Root.Children) != 1 {
		t.Fatalf("expected 1 root goal, got %d", len(tree.Root.Children))
	}
	g1 := tree.Root.Children[0]
	if g1.ID != "G-001" || g1.Progress.Total != 4 || g1.Progress.Completed != 1 || g1.Progress.Percent != 25 {
		t.Fatalf("expected G-001 rollup 1/4 (25%%), got %+v", g1.Progress)
	}
	if len(g1.Children) != 1 || g1.Children[0].ID != "G-002" {
		t.Fatalf("expected G-002 under G-001, got %+v", g1.Children)
	}
	g2 := g1.Children[0]
	if len(g2.Children) != 1 || g2.Children[0].ID != "G-003" {
		t.Fatalf("expected G-003 under G-002, got %+v", g2.Children)
	}
	g3 := g2.Children[0]
	if len(g3.Children) != 1 || g3.Children[0].ID != "T-001" {
		t.Fatalf("expected single root task T-001 under G-003, got %+v", g3.Children)
	}
	t1 := g3.Children[0]
	if t1.SubtaskProgress == nil || t1.SubtaskProgress.Total != 3 || t1.SubtaskProgress.Completed != 1 {
		t.Fatalf("expected T-001 subtask progress 1/3, got %+v", t1.SubtaskProgress)
	}
	if len(t1.Children) != 1 || t1.Children[0].ID != "T-002" {
		t.Fatalf("expected T-002 under T-001, got %+v", t1.Children)
	}
	t2 := t1.Children[0]
	if t2.SubtaskProgress == nil || t2.SubtaskProgress.Total != 2 || t2.SubtaskProgress.Completed != 1 || t2.SubtaskProgress.Percent != 50 {
		t.Fatalf("expected T-002 subtask progress 1/2 (50%%), got %+v", t2.SubtaskProgress)
	}
	if len(t2.Children) != 2 || t2.Children[0].ID != "T-003" || t2.Children[1].ID != "T-004" {
		t.Fatalf("expected [T-003, T-004] under T-002, got %+v", t2.Children)
	}

	// Timeline should also carry parent_goal / child_goal_ids and DFS-ordered tasks
	tl := graph.BuildTimeline(snap)
	var g3Node *graph.TimelineNode
	for i := range tl.Nodes {
		if tl.Nodes[i].ID == "G-003" {
			g3Node = &tl.Nodes[i]
		}
	}
	if g3Node == nil || g3Node.ParentGoal != "G-002" {
		t.Fatalf("expected timeline G-003 parent_goal=G-002, got %+v", g3Node)
	}
	if len(g3Node.Tasks) != 4 || g3Node.Tasks[0].ID != "T-001" || g3Node.Tasks[1].ID != "T-002" {
		t.Fatalf("expected DFS ordered tasks in timeline node, got %+v", g3Node.Tasks)
	}
}
