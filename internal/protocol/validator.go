package protocol

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/Vangalle/Project-Board/internal/model"
)

// ValidateSnapshot checks schema conformance, referential integrity, DAG acyclicity, and file paths.
func ValidateSnapshot(project model.ProjectIndex, goals []model.Goal, tasks []model.Task, comms []model.CommMessage, architectures ...model.ArchitectureDoc) []model.ValidationIssue {
	var issues []model.ValidationIssue

	// 1. Validate project index
	if project.ID == "" {
		issues = append(issues, model.ValidationIssue{
			Severity: "error",
			File:     project.IndexFilePath,
			Field:    "id",
			Message:  "project index is missing required field 'id'",
		})
	}
	if project.Title == "" {
		issues = append(issues, model.ValidationIssue{
			Severity: "error",
			File:     project.IndexFilePath,
			Field:    "title",
			Message:  "project index is missing required field 'title'",
		})
	}

	knownAgents := make(map[string]bool, len(project.Agents))
	for _, a := range project.Agents {
		if a.ID == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     project.IndexFilePath,
				Field:    "agents[].id",
				Message:  "agent entry is missing 'id'",
			})
			continue
		}
		if knownAgents[a.ID] {
			issues = append(issues, model.ValidationIssue{
				Severity: "warning",
				File:     project.IndexFilePath,
				Field:    "agents",
				Message:  fmt.Sprintf("duplicate agent id %q", a.ID),
			})
		}
		knownAgents[a.ID] = true
	}

	// 2. Validate goals
	goalMap := make(map[string]model.Goal, len(goals))
	for _, g := range goals {
		if g.ID == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     g.FilePath,
				Field:    "id",
				Message:  "goal is missing required field 'id'",
			})
			continue
		}
		if _, dup := goalMap[g.ID]; dup {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     g.FilePath,
				Field:    "id",
				Message:  fmt.Sprintf("duplicate goal id %q", g.ID),
			})
		}
		goalMap[g.ID] = g

		if g.Title == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     g.FilePath,
				Field:    "title",
				Message:  fmt.Sprintf("goal %s is missing 'title'", g.ID),
			})
		}
	}

	// Goal references & cycle detection
	for _, g := range goals {
		if g.ParentGoal != "" {
			if g.ParentGoal == g.ID {
				issues = append(issues, model.ValidationIssue{
					Severity: "error",
					File:     g.FilePath,
					Field:    "parent_goal",
					Message:  fmt.Sprintf("goal %s cannot be its own parent_goal", g.ID),
				})
			} else if _, ok := goalMap[g.ParentGoal]; !ok {
				issues = append(issues, model.ValidationIssue{
					Severity: "error",
					File:     g.FilePath,
					Field:    "parent_goal",
					Message:  fmt.Sprintf("goal %s references unknown parent_goal %q", g.ID, g.ParentGoal),
				})
			}
		}
		for _, prev := range g.InheritsFrom {
			if prev == g.ID {
				issues = append(issues, model.ValidationIssue{
					Severity: "error",
					File:     g.FilePath,
					Field:    "inherits_from",
					Message:  fmt.Sprintf("goal %s cannot inherit from itself", g.ID),
				})
			} else if _, ok := goalMap[prev]; !ok {
				issues = append(issues, model.ValidationIssue{
					Severity: "error",
					File:     g.FilePath,
					Field:    "inherits_from",
					Message:  fmt.Sprintf("goal %s inherits from unknown goal %q", g.ID, prev),
				})
			}
		}
	}

	if cycle := detectGoalCycle(goalMap); len(cycle) > 0 {
		issues = append(issues, model.ValidationIssue{
			Severity: "error",
			File:     project.IndexFilePath,
			Field:    "inherits_from",
			Message:  fmt.Sprintf("cycle detected in goal inheritance graph: %v", cycle),
			Hint:     "Remove a circular inherits_from reference so the Marvel timeline remains a valid DAG.",
		})
	}
	if cycle := detectParentGoalCycle(goalMap); len(cycle) > 0 {
		issues = append(issues, model.ValidationIssue{
			Severity: "error",
			File:     project.IndexFilePath,
			Field:    "parent_goal",
			Message:  fmt.Sprintf("cycle detected in goal hierarchy (parent_goal): %v", cycle),
			Hint:     "Remove a circular parent_goal reference so the Goal Tree remains a valid tree.",
		})
	}

	// 3. Validate tasks
	taskMap := make(map[string]model.Task, len(tasks))
	for _, t := range tasks {
		if t.ID == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     t.FilePath,
				Field:    "id",
				Message:  "task is missing required field 'id'",
			})
			continue
		}
		if _, dup := taskMap[t.ID]; dup {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     t.FilePath,
				Field:    "id",
				Message:  fmt.Sprintf("duplicate task id %q", t.ID),
			})
		}
		taskMap[t.ID] = t

		if t.Title == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     t.FilePath,
				Field:    "title",
				Message:  fmt.Sprintf("task %s is missing 'title'", t.ID),
			})
		}
		if t.GoalID == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "warning",
				File:     t.FilePath,
				Field:    "goal_id",
				Message:  fmt.Sprintf("task %s has no goal_id (will appear under orphan group)", t.ID),
			})
		} else if _, ok := goalMap[t.GoalID]; !ok {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     t.FilePath,
				Field:    "goal_id",
				Message:  fmt.Sprintf("task %s references unknown goal_id %q", t.ID, t.GoalID),
			})
		}
		if !model.IsValidTaskStatus(t.Status) {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     t.FilePath,
				Field:    "status",
				Message:  fmt.Sprintf("task %s has invalid status %q", t.ID, t.Status),
				Hint:     "Use one of: unassigned, assigned, in_progress, stalled, completed",
			})
		}
		if t.Assignee != "" && len(knownAgents) > 0 && !knownAgents[t.Assignee] {
			issues = append(issues, model.ValidationIssue{
				Severity: "warning",
				File:     t.FilePath,
				Field:    "assignee",
				Message:  fmt.Sprintf("task %s is assigned to unregistered agent %q", t.ID, t.Assignee),
				Hint:     "Register this agent in index.md or via API if auto-claim hooks are desired.",
			})
		}
		for _, cf := range t.CodeFiles {
			if cf.Path == "" {
				continue
			}
			fullPath := cf.Path
			if !filepath.IsAbs(fullPath) && project.ResolvedScope != "" {
				fullPath = filepath.Join(project.ResolvedScope, cf.Path)
			}
			if _, err := os.Stat(fullPath); err != nil {
				issues = append(issues, model.ValidationIssue{
					Severity: "warning",
					File:     t.FilePath,
					Field:    "code_files",
					Message:  fmt.Sprintf("linked code file %q not found inside project scope", cf.Path),
				})
			}
		}
	}

	for _, t := range tasks {
		if t.ParentTask != "" {
			if t.ParentTask == t.ID {
				issues = append(issues, model.ValidationIssue{
					Severity: "error",
					File:     t.FilePath,
					Field:    "parent_task",
					Message:  fmt.Sprintf("task %s cannot be its own parent_task", t.ID),
				})
			} else if parent, ok := taskMap[t.ParentTask]; !ok {
				issues = append(issues, model.ValidationIssue{
					Severity: "error",
					File:     t.FilePath,
					Field:    "parent_task",
					Message:  fmt.Sprintf("task %s references unknown parent_task %q", t.ID, t.ParentTask),
				})
			} else if t.GoalID != "" && parent.GoalID != "" && t.GoalID != parent.GoalID {
				issues = append(issues, model.ValidationIssue{
					Severity: "warning",
					File:     t.FilePath,
					Field:    "goal_id",
					Message:  fmt.Sprintf("subtask %s has goal_id %q which differs from parent_task %s goal_id %q", t.ID, t.GoalID, parent.ID, parent.GoalID),
					Hint:     "Align subtask goal_id with its parent_task for consistent Kanban and Swimlane grouping.",
				})
			}
		}
		for _, dep := range t.DependsOn {
			if _, ok := taskMap[dep]; !ok {
				issues = append(issues, model.ValidationIssue{
					Severity: "warning",
					File:     t.FilePath,
					Field:    "depends_on",
					Message:  fmt.Sprintf("task %s depends on unknown task %q", t.ID, dep),
				})
			}
		}
	}
	if cycle := detectParentTaskCycle(taskMap); len(cycle) > 0 {
		issues = append(issues, model.ValidationIssue{
			Severity: "error",
			File:     project.IndexFilePath,
			Field:    "parent_task",
			Message:  fmt.Sprintf("cycle detected in task hierarchy (parent_task): %v", cycle),
			Hint:     "Remove a circular parent_task reference so tasks form a valid tree.",
		})
	}

	// 4. Validate comms
	for _, c := range comms {
		if c.ID == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     c.FilePath,
				Field:    "id",
				Message:  "comm message is missing required field 'id'",
			})
		}
		if c.FromAgent == "" || c.ToAgent == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "error",
				File:     c.FilePath,
				Field:    "from_agent/to_agent",
				Message:  fmt.Sprintf("comm %s must specify both from_agent and to_agent", c.ID),
			})
		}
	}

	// 5. Validate architecture documents & node bindings
	for _, arch := range architectures {
		if arch.Title == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "warning",
				File:     arch.FilePath,
				Field:    "title",
				Message:  fmt.Sprintf("architecture doc %s is missing 'title'", arch.ID),
			})
		}
		if arch.Mermaid == "" {
			issues = append(issues, model.ValidationIssue{
				Severity: "warning",
				File:     arch.FilePath,
				Field:    "body",
				Message:  fmt.Sprintf("architecture doc %s does not contain a ```mermaid``` code block", arch.ID),
			})
		}
		for nodeID, binding := range arch.Nodes {
			for _, gid := range binding.Goals {
				if _, ok := goalMap[gid]; !ok {
					issues = append(issues, model.ValidationIssue{
						Severity: "warning",
						File:     arch.FilePath,
						Field:    "nodes." + nodeID + ".goals",
						Message:  fmt.Sprintf("architecture node %q references unknown goal %q", nodeID, gid),
					})
				}
			}
			for _, tid := range binding.Tasks {
				if _, ok := taskMap[tid]; !ok {
					issues = append(issues, model.ValidationIssue{
						Severity: "warning",
						File:     arch.FilePath,
						Field:    "nodes." + nodeID + ".tasks",
						Message:  fmt.Sprintf("architecture node %q references unknown task %q", nodeID, tid),
					})
				}
			}
		}
	}

	return issues
}

func detectGoalCycle(goals map[string]model.Goal) []string {
	// 0 = unvisited, 1 = visiting, 2 = visited
	state := make(map[string]int, len(goals))
	var stack []string

	var dfs func(id string) []string
	dfs = func(id string) []string {
		state[id] = 1
		stack = append(stack, id)
		g := goals[id]
		for _, dep := range g.InheritsFrom {
			if _, ok := goals[dep]; !ok {
				continue
			}
			if state[dep] == 1 {
				return append(append([]string{}, stack...), dep)
			}
			if state[dep] == 0 {
				if cyc := dfs(dep); len(cyc) > 0 {
					return cyc
				}
			}
		}
		stack = stack[:len(stack)-1]
		state[id] = 2
		return nil
	}

	for id := range goals {
		if state[id] == 0 {
			if cyc := dfs(id); len(cyc) > 0 {
				return cyc
			}
		}
	}
	return nil
}

func detectParentGoalCycle(goals map[string]model.Goal) []string {
	state := make(map[string]int, len(goals))
	var stack []string

	var dfs func(id string) []string
	dfs = func(id string) []string {
		state[id] = 1
		stack = append(stack, id)
		p := goals[id].ParentGoal
		if p != "" && p != id {
			if _, ok := goals[p]; ok {
				if state[p] == 1 {
					return append(append([]string{}, stack...), p)
				}
				if state[p] == 0 {
					if cyc := dfs(p); len(cyc) > 0 {
						return cyc
					}
				}
			}
		}
		stack = stack[:len(stack)-1]
		state[id] = 2
		return nil
	}

	for id := range goals {
		if state[id] == 0 {
			if cyc := dfs(id); len(cyc) > 0 {
				return cyc
			}
		}
	}
	return nil
}

func detectParentTaskCycle(tasks map[string]model.Task) []string {
	state := make(map[string]int, len(tasks))
	var stack []string

	var dfs func(id string) []string
	dfs = func(id string) []string {
		state[id] = 1
		stack = append(stack, id)
		p := tasks[id].ParentTask
		if p != "" && p != id {
			if _, ok := tasks[p]; ok {
				if state[p] == 1 {
					return append(append([]string{}, stack...), p)
				}
				if state[p] == 0 {
					if cyc := dfs(p); len(cyc) > 0 {
						return cyc
					}
				}
			}
		}
		stack = stack[:len(stack)-1]
		state[id] = 2
		return nil
	}

	for id := range tasks {
		if state[id] == 0 {
			if cyc := dfs(id); len(cyc) > 0 {
				return cyc
			}
		}
	}
	return nil
}
