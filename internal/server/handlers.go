package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/Vangalle/Project-Board/internal/graph"
	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/protocol"
	"github.com/Vangalle/Project-Board/internal/store"
	"github.com/go-chi/chi/v5"
)

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	writeJSON(w, http.StatusOK, map[string]any{
		"status":         "ok",
		"version":        snap.Version,
		"project_id":     snap.Project.ID,
		"project_title":  snap.Project.Title,
		"index_file":     snap.Project.IndexFilePath,
		"resolved_scope": snap.Project.ResolvedScope,
		"sse_clients":    s.broker.ClientCount(),
		"uptime_seconds": int(time.Since(s.startedAt).Seconds()),
	})
}

func (s *Server) handleSnapshot(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.store.Snapshot())
}

func (s *Server) handleReload(w http.ResponseWriter, r *http.Request) {
	s.store.Git().ClearInvalid()
	snap, err := s.store.ReloadAndNotify()
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) handleValidate(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	errorsCount := 0
	warningsCount := 0
	for _, iss := range snap.ValidationIssues {
		if iss.Severity == "error" {
			errorsCount++
		} else {
			warningsCount++
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"valid":          errorsCount == 0,
		"errors_count":   errorsCount,
		"warnings_count": warningsCount,
		"issues":         snap.ValidationIssues,
	})
}

func (s *Server) handlePrompt(w http.ResponseWriter, r *http.Request) {
	format := r.URL.Query().Get("format")
	snap := s.store.Snapshot()
	full := protocol.RenderAgentPrompt(snap.Project)
	snippet := protocol.RenderAgentsSnippet(snap.Project)
	if format == "text" || format == "markdown" {
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(full))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"protocol_prompt": full,
		"agents_snippet":  snippet,
	})
}

func (s *Server) handleSSE(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	s.broker.ServeHTTP(w, r, snap.Version)
}

func (s *Server) handleDispatches(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"dispatches": s.dispatcher.RecentDispatches(),
	})
}

func (s *Server) handleGetProject(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	writeJSON(w, http.StatusOK, map[string]any{
		"project": snap.Project,
		"summary": snap.Summary,
	})
}

func (s *Server) handlePatchProject(w http.ResponseWriter, r *http.Request) {
	var patch store.ProjectPatch
	if err := decodeJSON(r, &patch); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	proj, err := s.store.UpdateProject(patch)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, proj)
}

func (s *Server) handleListAgents(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	writeJSON(w, http.StatusOK, map[string]any{
		"agents": snap.Project.Agents,
	})
}

func (s *Server) handleRegisterAgent(w http.ResponseWriter, r *http.Request) {
	var cfg model.AgentConfig
	if err := decodeJSON(r, &cfg); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	proj, err := s.store.RegisterAgent(cfg)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, proj.Agents)
}

func (s *Server) handleAgentPending(w http.ResponseWriter, r *http.Request) {
	agentID := chi.URLParam(r, "id")
	pending := s.store.PendingForAgent(agentID)
	writeJSON(w, http.StatusOK, map[string]any{
		"agent_id": agentID,
		"count":    len(pending),
		"tasks":    pending,
	})
}

func (s *Server) handleKanban(w http.ResponseWriter, r *http.Request) {
	goalID := r.URL.Query().Get("goal_id")
	agentID := r.URL.Query().Get("agent_id")
	q := r.URL.Query().Get("q")
	writeJSON(w, http.StatusOK, s.store.KanbanView(goalID, agentID, q))
}

func (s *Server) handleSwimlanes(w http.ResponseWriter, r *http.Request) {
	groupBy := r.URL.Query().Get("group_by")
	writeJSON(w, http.StatusOK, s.store.SwimlaneView(groupBy))
}

func (s *Server) handleTreeGraph(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, graph.BuildTree(s.store.Snapshot()))
}

func (s *Server) handleTimelineGraph(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, graph.BuildTimeline(s.store.Snapshot()))
}

func (s *Server) handleListGoals(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	writeJSON(w, http.StatusOK, map[string]any{
		"version": snap.Version,
		"goals":   snap.Goals,
	})
}

func (s *Server) handleGetGoal(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	snap := s.store.Snapshot()
	for _, g := range snap.Goals {
		if g.ID == id {
			tasks := []model.Task{}
			for _, t := range snap.Tasks {
				if t.GoalID == id {
					tasks = append(tasks, t)
				}
			}
			childGoals := []model.Goal{}
			for _, cg := range snap.Goals {
				if cg.ParentGoal == id {
					childGoals = append(childGoals, cg)
				}
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"goal":        g,
				"child_goals": childGoals,
				"tasks":       tasks,
			})
			return
		}
	}
	writeErr(w, store.ErrNotFound)
}

func (s *Server) handleCreateGoal(w http.ResponseWriter, r *http.Request) {
	var in store.CreateGoalInput
	if err := decodeJSON(r, &in); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	g, err := s.store.CreateGoal(in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, g)
}

func (s *Server) handleUpdateGoal(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var patch store.GoalPatch
	if err := decodeJSON(r, &patch); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	g, err := s.store.UpdateGoal(id, patch)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, g)
}

func (s *Server) handleDeleteGoal(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.DeleteGoal(id); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListTasks(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	goalID := r.URL.Query().Get("goal_id")
	parentTask := r.URL.Query().Get("parent_task")
	agentID := r.URL.Query().Get("agent_id")
	statusFilter := model.TaskStatus(r.URL.Query().Get("status"))

	var out []model.Task
	for _, t := range snap.Tasks {
		if goalID != "" && t.GoalID != goalID {
			continue
		}
		if parentTask != "" && t.ParentTask != parentTask {
			continue
		}
		if agentID != "" && t.Assignee != agentID {
			continue
		}
		if statusFilter != "" && t.EffectiveStatus != statusFilter {
			continue
		}
		out = append(out, t)
	}
	if out == nil {
		out = []model.Task{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"version": snap.Version,
		"tasks":   out,
	})
}

func (s *Server) handleGetTask(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	snap := s.store.Snapshot()
	for _, t := range snap.Tasks {
		if t.ID == id {
			comms := []model.CommMessage{}
			for _, c := range snap.Comms {
				if c.TaskID == id {
					comms = append(comms, c)
				}
			}
			subtasks := []model.Task{}
			for _, st := range snap.Tasks {
				if st.ParentTask == id {
					subtasks = append(subtasks, st)
				}
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"task":     t,
				"subtasks": subtasks,
				"comms":    comms,
			})
			return
		}
	}
	writeErr(w, store.ErrNotFound)
}

func (s *Server) handleCreateTask(w http.ResponseWriter, r *http.Request) {
	var in store.CreateTaskInput
	if err := decodeJSON(r, &in); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if in.CreatedBy == "" {
		in.CreatedBy = r.Header.Get("X-Agent-ID")
	}
	t, err := s.store.CreateTask(in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, t)
}

func (s *Server) handleUpdateTask(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var patch store.TaskPatch
	if err := decodeJSON(r, &patch); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if patch.Actor == "" {
		patch.Actor = r.Header.Get("X-Agent-ID")
	}
	t, err := s.store.UpdateTask(id, patch)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (s *Server) handleDeleteTask(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.DeleteTask(id); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAssignTask(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		AgentID string `json:"agent_id"`
		Actor   string `json:"actor"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if req.Actor == "" {
		req.Actor = r.Header.Get("X-Agent-ID")
	}
	t, err := s.store.AssignTask(id, req.AgentID, req.Actor)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (s *Server) handleClaimTask(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		AgentID      string `json:"agent_id"`
		LeaseMinutes int    `json:"lease_minutes"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if req.AgentID == "" {
		req.AgentID = r.Header.Get("X-Agent-ID")
	}
	t, err := s.store.ClaimTask(id, req.AgentID, req.LeaseMinutes)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (s *Server) handleReleaseTask(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		AgentID string `json:"agent_id"`
		Reason  string `json:"reason"`
	}
	_ = decodeJSON(r, &req)
	if req.AgentID == "" {
		req.AgentID = r.Header.Get("X-Agent-ID")
	}
	t, err := s.store.ReleaseTask(id, req.AgentID, req.Reason)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (s *Server) handleCompleteTask(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		AgentID   string              `json:"agent_id"`
		Summary   string              `json:"summary"`
		Commits   []string            `json:"git_commits"`
		CodeFiles []model.CodeFileRef `json:"code_files"`
	}
	_ = decodeJSON(r, &req)
	if req.AgentID == "" {
		req.AgentID = r.Header.Get("X-Agent-ID")
	}
	t, err := s.store.CompleteTask(id, req.AgentID, req.Summary, req.Commits, req.CodeFiles)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (s *Server) handleDiscoverCommits(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	commits := s.store.Git().DiscoverTaskCommits(id, 20)
	if commits == nil {
		commits = []model.GitCommitInfo{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"task_id": id,
		"commits": commits,
	})
}

func (s *Server) handleListComms(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	taskID := r.URL.Query().Get("task_id")
	toAgent := r.URL.Query().Get("to_agent")
	fromAgent := r.URL.Query().Get("from_agent")
	unreadBy := r.URL.Query().Get("unread_by")

	var out []model.CommMessage
	for _, c := range snap.Comms {
		if taskID != "" && c.TaskID != taskID {
			continue
		}
		if toAgent != "" && c.ToAgent != toAgent && c.ToAgent != "*" {
			continue
		}
		if fromAgent != "" && c.FromAgent != fromAgent {
			continue
		}
		if unreadBy != "" && containsStr(c.ReadBy, unreadBy) {
			continue
		}
		out = append(out, c)
	}
	if out == nil {
		out = []model.CommMessage{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"version": snap.Version,
		"comms":   out,
	})
}

func (s *Server) handlePostComm(w http.ResponseWriter, r *http.Request) {
	var in store.PostCommInput
	if err := decodeJSON(r, &in); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if in.FromAgent == "" {
		in.FromAgent = r.Header.Get("X-Agent-ID")
	}
	msg, err := s.store.PostComm(in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, msg)
}

func (s *Server) handleMarkCommRead(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		AgentID string `json:"agent_id"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if req.AgentID == "" {
		req.AgentID = r.Header.Get("X-Agent-ID")
	}
	msg, err := s.store.MarkCommRead(id, req.AgentID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, msg)
}

func (s *Server) handleListArchitectures(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	archs := snap.Architectures
	if archs == nil {
		archs = []model.ArchitectureDoc{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"version":       snap.Version,
		"architectures": archs,
	})
}

func (s *Server) handleSaveArchitecture(w http.ResponseWriter, r *http.Request) {
	var in store.SaveArchitectureInput
	if err := decodeJSON(r, &in); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	doc, err := s.store.SaveArchitecture(in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

func (s *Server) handleDeleteArchitecture(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.DeleteArchitecture(id); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		return err
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeBadRequest(w http.ResponseWriter, msg string) {
	writeJSON(w, http.StatusBadRequest, map[string]string{"error": msg})
}

func writeErr(w http.ResponseWriter, err error) {
	code := http.StatusInternalServerError
	switch {
	case errors.Is(err, store.ErrNotFound):
		code = http.StatusNotFound
	case errors.Is(err, store.ErrAlreadyExists), errors.Is(err, store.ErrAlreadyClaimed), errors.Is(err, store.ErrConflict), errors.Is(err, store.ErrTaskCompleted):
		code = http.StatusConflict
	case errors.Is(err, store.ErrInvalidInput):
		code = http.StatusBadRequest
	}
	writeJSON(w, code, map[string]string{"error": err.Error()})
}

func containsStr(list []string, target string) bool {
	target = strings.TrimSpace(target)
	for _, s := range list {
		if s == target {
			return true
		}
	}
	return false
}
