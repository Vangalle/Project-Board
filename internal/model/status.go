package model

import (
	"fmt"
	"math"
	"time"
)

const DefaultStalledAfterHours = 72 // 3 days

// IsValidTaskStatus reports whether s is one of the five canonical task statuses.
func IsValidTaskStatus(s TaskStatus) bool {
	_, ok := StatusCatalog[s]
	return ok
}

// OrderedStatusCatalog returns the 5 status definitions in display order.
func OrderedStatusCatalog() []StatusMeta {
	out := make([]StatusMeta, 0, len(AllTaskStatuses))
	for _, s := range AllTaskStatuses {
		out = append(out, StatusCatalog[s])
	}
	return out
}

// ComputeEffectiveStatus evaluates the task's effective status tag according to:
//  1. Completed tasks stay completed.
//  2. Explicitly stalled tasks stay stalled.
//  3. In-progress tasks whose last activity exceeds stalledAfterHours (default 72h / 3 days)
//     automatically transition to effective status "stalled" ("已搁置") with IsAutoStalled=true.
//  4. Tasks with no assignee and not started/completed resolve to "unassigned" ("未分配").
//  5. Tasks with an assignee and not started resolve to "assigned" ("已分配/未开始").
func ComputeEffectiveStatus(t *Task, now time.Time, stalledAfterHours int) {
	if stalledAfterHours <= 0 {
		stalledAfterHours = DefaultStalledAfterHours
	}

	// If an external terminal agent wrote claimed_by directly to the markdown file without
	// updating assignee, automatically mirror claimed_by -> assignee so the UI always displays it.
	if t.Assignee == "" && t.ClaimedBy != "" {
		t.Assignee = t.ClaimedBy
	}

	// Compute claim source: self-claimed vs explicitly assigned by someone else
	t.ClaimSource = ""
	if t.Assignee != "" {
		if t.AssignedBy != "" && t.AssignedBy != "self" && t.AssignedBy != t.Assignee {
			t.ClaimSource = "assigned"
		} else if t.ClaimedBy != "" || t.AssignedBy == "self" || t.AssignedBy == t.Assignee {
			t.ClaimSource = "self"
		} else if t.CreatedBy != "" && t.CreatedBy != t.Assignee {
			t.AssignedBy = t.CreatedBy
			t.ClaimSource = "assigned"
		}
	}

	raw := t.Status
	if raw == "" {
		if t.Assignee == "" {
			raw = StatusUnassigned
		} else {
			raw = StatusAssigned
		}
		t.Status = raw
	}

	// Normalize consistency between status and assignee for unassigned/assigned
	if raw == StatusUnassigned && t.Assignee != "" {
		raw = StatusAssigned
	} else if raw == StatusAssigned && t.Assignee == "" {
		raw = StatusUnassigned
	}

	t.IsAutoStalled = false
	t.StalledHours = 0
	effective := raw

	// Determine reference activity timestamp for stalled calculation
	refTime := t.LastActivityAt
	if refTime.IsZero() {
		if t.StartedAt != nil && !t.StartedAt.IsZero() {
			refTime = *t.StartedAt
		} else if !t.CreatedAt.IsZero() {
			refTime = t.CreatedAt
		}
	}

	switch raw {
	case StatusCompleted:
		effective = StatusCompleted
	case StatusStalled:
		effective = StatusStalled
		if !refTime.IsZero() {
			hours := now.Sub(refTime).Hours()
			if hours > 0 {
				t.StalledHours = math.Round(hours*10) / 10
			}
		}
	case StatusInProgress:
		if !refTime.IsZero() {
			idleHours := now.Sub(refTime).Hours()
			if idleHours >= float64(stalledAfterHours) {
				effective = StatusStalled
				t.IsAutoStalled = true
				t.StalledHours = math.Round(idleHours*10) / 10
			}
		}
	default:
		effective = raw
	}

	t.EffectiveStatus = effective
	if meta, ok := StatusCatalog[effective]; ok {
		t.StatusLabelZH = meta.LabelZH
		t.StatusLabelEN = meta.LabelEN
	} else {
		t.StatusLabelZH = string(effective)
		t.StatusLabelEN = string(effective)
	}
}

// ValidateStatusTransition checks whether changing a task to newStatus with assignee is coherent.
func ValidateStatusTransition(newStatus TaskStatus, assignee string) error {
	if !IsValidTaskStatus(newStatus) {
		return fmt.Errorf("invalid status %q: must be one of unassigned, assigned, in_progress, stalled, completed", newStatus)
	}
	if newStatus == StatusAssigned && assignee == "" {
		return fmt.Errorf("status 'assigned' requires a non-empty assignee")
	}
	return nil
}

// ComputeGoalProgress calculates task counts and completion percentage for a slice of tasks.
func ComputeGoalProgress(tasks []Task) GoalProgress {
	byStatus := make(map[TaskStatus]int, len(AllTaskStatuses))
	for _, s := range AllTaskStatuses {
		byStatus[s] = 0
	}
	p := GoalProgress{
		Total:    len(tasks),
		ByStatus: byStatus,
	}
	for _, t := range tasks {
		st := t.EffectiveStatus
		if st == "" {
			st = t.Status
		}
		p.ByStatus[st]++
		switch st {
		case StatusCompleted:
			p.Completed++
		case StatusInProgress:
			p.InProgress++
		case StatusAssigned:
			p.Assigned++
		case StatusUnassigned:
			p.Unassigned++
		case StatusStalled:
			p.Stalled++
		}
	}
	if p.Total > 0 {
		p.Percent = math.Round((float64(p.Completed)/float64(p.Total))*1000) / 10
	}
	return p
}
