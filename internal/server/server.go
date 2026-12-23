package server

import (
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/Vangalle/Project-Board/internal/autoclaim"
	"github.com/Vangalle/Project-Board/internal/mcpserver"
	"github.com/Vangalle/Project-Board/internal/runner"
	"github.com/Vangalle/Project-Board/internal/store"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// Config holds HTTP server options.
type Config struct {
	Addr     string
	UIDir    string // Optional static web UI directory (for finalized frontend bundle)
	APIURL   string
}

// Server exposes the high-performance REST + SSE API for Web UIs and Agents.
type Server struct {
	store      *store.Store
	broker     *SSEBroker
	dispatcher *autoclaim.Dispatcher
	runner     *runner.Manager
	router     chi.Router
	startedAt  time.Time
}

// New constructs a configured Server wired to s and its event bus.
func New(s *store.Store, cfg Config) *Server {
	broker := NewSSEBroker()
	s.Subscribe(broker.Broadcast)

	apiURL := cfg.APIURL
	if apiURL == "" {
		addr := cfg.Addr
		if addr == "" {
			addr = ":8080"
		}
		if addr[0] == ':' {
			apiURL = "http://127.0.0.1" + addr
		} else {
			apiURL = "http://" + addr
		}
	}
	dispatcher := autoclaim.NewDispatcher(s, apiURL)
	runMgr := runner.NewManager(s)

	srv := &Server{
		store:      s,
		broker:     broker,
		dispatcher: dispatcher,
		runner:     runMgr,
		startedAt:  time.Now().UTC(),
	}

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(middleware.RealIP)
	r.Use(corsMiddleware)

	r.Route("/api/v1", func(api chi.Router) {
		api.Get("/health", srv.handleHealth)
		api.Get("/snapshot", srv.handleSnapshot)
		api.Post("/reload", srv.handleReload)
		api.Get("/validate", srv.handleValidate)
		api.Get("/prompt", srv.handlePrompt)
		api.Get("/events", srv.handleSSE)
		api.Get("/dispatches", srv.handleDispatches)

		// Project & Agents + Control Panel
		api.Get("/project", srv.handleGetProject)
		api.Patch("/project", srv.handlePatchProject)
		api.Get("/agents", srv.handleListAgents)
		api.Post("/agents", srv.handleRegisterAgent)
		api.Get("/agents/control", srv.handleAgentControlState)
		api.Get("/agents/models", srv.handleScanModels)
		api.Delete("/agents/{id}", srv.handleDeleteAgent)
		api.Post("/agents/{id}/pause", srv.handlePauseAgent)
		api.Post("/agents/{id}/preview", srv.handlePreviewAgentRun)
		api.Post("/agents/{id}/run", srv.handleRunAgent)
		api.Post("/agents/{id}/stop", srv.handleStopAgent)
		api.Get("/agents/{id}/pending", srv.handleAgentPending)

		// Agent Runs & Lightweight Worktrees / Merge
		api.Get("/runs", srv.handleListRuns)
		api.Get("/runs/{id}", srv.handleGetRun)
		api.Get("/worktrees", srv.handleListWorktrees)
		api.Post("/worktrees/{agentId}/ensure", srv.handleEnsureWorktree)
		api.Post("/worktrees/{agentId}/merge", srv.handleMergeWorktree)
		api.Post("/worktrees/{agentId}/clean", srv.handleCleanWorktree)

		// Views: Kanban, Swimlanes, Tree, Marvel Timeline
		api.Get("/board", srv.handleKanban)
		api.Get("/swimlanes", srv.handleSwimlanes)
		api.Get("/graph/tree", srv.handleTreeGraph)
		api.Get("/graph/timeline", srv.handleTimelineGraph)

		// Sub-Goals CRUD
		api.Get("/goals", srv.handleListGoals)
		api.Post("/goals", srv.handleCreateGoal)
		api.Get("/goals/{id}", srv.handleGetGoal)
		api.Patch("/goals/{id}", srv.handleUpdateGoal)
		api.Delete("/goals/{id}", srv.handleDeleteGoal)

		// Tasks CRUD + Workflow Actions
		api.Get("/tasks", srv.handleListTasks)
		api.Post("/tasks", srv.handleCreateTask)
		api.Get("/tasks/{id}", srv.handleGetTask)
		api.Patch("/tasks/{id}", srv.handleUpdateTask)
		api.Delete("/tasks/{id}", srv.handleDeleteTask)
		api.Post("/tasks/{id}/assign", srv.handleAssignTask)
		api.Post("/tasks/{id}/claim", srv.handleClaimTask)
		api.Post("/tasks/{id}/release", srv.handleReleaseTask)
		api.Post("/tasks/{id}/complete", srv.handleCompleteTask)
		api.Get("/tasks/{id}/discover-commits", srv.handleDiscoverCommits)

		// Inter-Agent File Comms
		api.Get("/comms", srv.handleListComms)
		api.Post("/comms", srv.handlePostComm)
		api.Post("/comms/{id}/read", srv.handleMarkCommRead)

		// Architecture Diagrams (Mermaid + Progress Binding)
		api.Get("/architectures", srv.handleListArchitectures)
		api.Post("/architectures", srv.handleSaveArchitecture)
		api.Put("/architectures", srv.handleSaveArchitecture)
		api.Delete("/architectures/{id}", srv.handleDeleteArchitecture)
	})

	// Streamable HTTP MCP endpoint for remote or local AI agents
	r.Handle("/mcp", mcpserver.NewHTTPHandler(s))

	// Optional static Web UI serving (supports SPA history fallback)
	if cfg.UIDir != "" {
		if st, err := os.Stat(cfg.UIDir); err == nil && st.IsDir() {
			srv.mountStaticUI(r, cfg.UIDir)
		}
	}

	srv.router = r
	return srv
}

// Handler returns the http.Handler for serving or testing.
func (s *Server) Handler() http.Handler {
	return s.router
}

// Dispatcher returns the auto-claim dispatcher instance.
func (s *Server) Dispatcher() *autoclaim.Dispatcher {
	return s.dispatcher
}

func (s *Server) mountStaticUI(r chi.Router, uiDir string) {
	fs := http.FileServer(http.Dir(uiDir))
	r.Get("/*", func(w http.ResponseWriter, req *http.Request) {
		clean := filepath.Clean(req.URL.Path)
		target := filepath.Join(uiDir, clean)
		if info, err := os.Stat(target); err == nil && !info.IsDir() {
			fs.ServeHTTP(w, req)
			return
		}
		// SPA fallback to index.html
		indexHTML := filepath.Join(uiDir, "index.html")
		if _, err := os.Stat(indexHTML); err == nil {
			http.ServeFile(w, req, indexHTML)
			return
		}
		http.NotFound(w, req)
	})
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Agent-ID")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
