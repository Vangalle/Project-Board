package server

import (
	"errors"
	"net/http"

	"github.com/Vangalle/Project-Board/internal/runner"
	"github.com/go-chi/chi/v5"
)

func (s *Server) handleAgentControlState(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	distros, wslAvail := runner.DetectWSLDistros()
	if distros == nil {
		distros = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"host_os":       runner.HostOS(),
		"wsl_available": wslAvail,
		"wsl_distros":   distros,
		"engines":       runner.ProbeSupportedEngines(snap.Project.Agents),
		"agents":        snap.Project.Agents,
		"active_runs":   s.runner.ActiveStatus(),
		"runs":          s.runner.ListRuns(30),
		"worktrees":     runner.ListWorktrees(snap.Project.ResolvedGit, snap.Project.Agents),
		"is_git_repo":   runner.IsGitRepo(snap.Project.ResolvedGit),
		"base_branch":   runner.DetectBaseBranch(snap.Project.ResolvedGit),
	})
}

func (s *Server) handleScanModels(w http.ResponseWriter, r *http.Request) {
	engine := r.URL.Query().Get("engine")
	rt := r.URL.Query().Get("runtime")
	distro := r.URL.Query().Get("wsl_distro")
	binPath := r.URL.Query().Get("binary_path")
	res := runner.ScanModels(engine, rt, distro, binPath)
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleDeleteAgent(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	proj, err := s.store.DeleteAgent(id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, proj.Agents)
}

func (s *Server) handlePauseAgent(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		Paused bool `json:"paused"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	cfg, err := s.store.SetAgentPaused(id, req.Paused)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) handlePreviewAgentRun(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		TaskID string `json:"task_id"`
		Prompt string `json:"prompt"`
	}
	_ = decodeJSON(r, &req)
	res, err := s.runner.PreviewTaskRun(id, req.TaskID, req.Prompt)
	if err != nil {
		writeRunnerErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleRunAgent(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		TaskID string `json:"task_id"`
		Prompt string `json:"prompt"`
		Claim  bool   `json:"claim"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if req.TaskID != "" && req.Claim {
		_, _ = s.store.ClaimTask(req.TaskID, id, 0)
	}
	run, err := s.runner.StartTaskRun(id, req.TaskID, req.Prompt)
	if err != nil {
		writeRunnerErr(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, run)
}

func (s *Server) handleStopAgent(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		ReleaseTask bool `json:"release_task"`
	}
	_ = decodeJSON(r, &req)
	run, err := s.runner.StopAgent(id, req.ReleaseTask)
	if err != nil {
		writeRunnerErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) handleListRuns(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"runs":        s.runner.ListRuns(50),
		"active_runs": s.runner.ActiveStatus(),
	})
}

func (s *Server) handleGetRun(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	run, ok := s.runner.GetRun(id)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "run not found"})
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) handleListWorktrees(w http.ResponseWriter, r *http.Request) {
	snap := s.store.Snapshot()
	writeJSON(w, http.StatusOK, map[string]any{
		"is_git_repo": runner.IsGitRepo(snap.Project.ResolvedGit),
		"base_branch": runner.DetectBaseBranch(snap.Project.ResolvedGit),
		"worktrees":   runner.ListWorktrees(snap.Project.ResolvedGit, snap.Project.Agents),
	})
}

func (s *Server) handleEnsureWorktree(w http.ResponseWriter, r *http.Request) {
	agentID := chi.URLParam(r, "agentId")
	var req struct {
		BaseBranch string `json:"base_branch"`
	}
	_ = decodeJSON(r, &req)
	snap := s.store.Snapshot()
	wt, err := runner.EnsureWorktree(snap.Project.ResolvedGit, agentID, req.BaseBranch)
	if err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, wt)
}

func (s *Server) handleMergeWorktree(w http.ResponseWriter, r *http.Request) {
	agentID := chi.URLParam(r, "agentId")
	var req struct {
		Mode          string `json:"mode"` // "agent" (default) | "direct"
		MergerAgentID string `json:"merger_agent_id"`
		TargetBranch  string `json:"target_branch"`
		AutoClean     bool   `json:"auto_clean"`
	}
	_ = decodeJSON(r, &req)
	if req.Mode == "" {
		req.Mode = "agent"
	}

	if req.Mode == "direct" {
		snap := s.store.Snapshot()
		out, err := runner.DirectMerge(snap.Project.ResolvedGit, agentID, req.TargetBranch, req.AutoClean)
		if err != nil {
			writeJSON(w, http.StatusConflict, map[string]any{
				"error":  err.Error(),
				"output": out,
			})
			return
		}
		wt := runner.InspectWorktree(snap.Project.ResolvedGit, agentID, req.TargetBranch)
		writeJSON(w, http.StatusOK, map[string]any{
			"mode":     "direct",
			"merged":   true,
			"output":   out,
			"worktree": wt,
		})
		return
	}

	run, err := s.runner.StartMergeRun(agentID, req.MergerAgentID, req.TargetBranch, req.AutoClean)
	if err != nil {
		writeRunnerErr(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{
		"mode": "agent",
		"run":  run,
	})
}

func (s *Server) handleCleanWorktree(w http.ResponseWriter, r *http.Request) {
	agentID := chi.URLParam(r, "agentId")
	var req struct {
		DeleteBranch bool `json:"delete_branch"`
	}
	_ = decodeJSON(r, &req)
	snap := s.store.Snapshot()
	if err := runner.CleanWorktree(snap.Project.ResolvedGit, agentID, req.DeleteBranch); err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"cleaned":  true,
		"agent_id": agentID,
		"worktree": runner.InspectWorktree(snap.Project.ResolvedGit, agentID, ""),
	})
}

func writeRunnerErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, runner.ErrAgentBusy):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	case errors.Is(err, runner.ErrUnsupportedEng):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	case errors.Is(err, runner.ErrBinaryMissing):
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
	default:
		writeErr(w, err)
	}
}
