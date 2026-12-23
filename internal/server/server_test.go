package server_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Vangalle/Project-Board/internal/mcpserver"
	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/server"
	"github.com/Vangalle/Project-Board/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestRESTSSEAndWebhookAutoClaim(t *testing.T) {
	dir := t.TempDir()
	_, err := store.InitProject(store.InitOptions{
		Dir:        dir,
		Title:      "Fullstack API Test",
		WithSample: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}

	// Webhook receiver that simulates an autonomous agent automatically claiming upon assignment!
	claimedViaWebhook := make(chan string, 1)
	var apiServer *httptest.Server
	webhookSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload struct {
			AgentID  string     `json:"agent_id"`
			ClaimURL string     `json:"claim_url"`
			Task     model.Task `json:"task"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		// Immediately claim the task back!
		claimBody, _ := json.Marshal(map[string]any{"agent_id": payload.AgentID})
		resp, err := http.Post(payload.ClaimURL, "application/json", bytes.NewReader(claimBody))
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		resp.Body.Close()
		claimedViaWebhook <- payload.Task.ID
		w.WriteHeader(http.StatusOK)
	}))
	defer webhookSrv.Close()

	// Register an auto-claim webhook agent
	_, err = st.RegisterAgent(model.AgentConfig{
		ID:        "agent-webhook-bot",
		Name:      "Webhook Bot",
		Role:      "auto-worker",
		AutoClaim: true,
		Trigger: model.AgentTrigger{
			Type:           "webhook",
			WebhookURL:     webhookSrv.URL,
			TimeoutSeconds: 5,
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	srv := server.New(st, server.Config{})
	apiServer = httptest.NewServer(srv.Handler())
	defer apiServer.Close()
	srv.Dispatcher().SetAPIURL(apiServer.URL)

	// 1. Verify Kanban, Swimlanes, Tree, Timeline, Validate, Prompt endpoints
	for _, ep := range []string{
		"/api/v1/health",
		"/api/v1/board",
		"/api/v1/swimlanes?group_by=goal",
		"/api/v1/swimlanes?group_by=agent",
		"/api/v1/graph/tree",
		"/api/v1/graph/timeline",
		"/api/v1/validate",
		"/api/v1/prompt",
	} {
		resp, err := http.Get(apiServer.URL + ep)
		if err != nil {
			t.Fatalf("GET %s failed: %v", ep, err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("GET %s returned %d", ep, resp.StatusCode)
		}
	}

	// 2. Open an SSE listener for agent-webhook-bot
	sseCtx, cancelSSE := context.WithCancel(context.Background())
	defer cancelSSE()
	sseReq, _ := http.NewRequestWithContext(sseCtx, http.MethodGet, apiServer.URL+"/api/v1/events?agent=agent-webhook-bot", nil)
	sseResp, err := http.DefaultClient.Do(sseReq)
	if err != nil {
		t.Fatalf("SSE connect failed: %v", err)
	}
	defer sseResp.Body.Close()

	sseEvents := make(chan string, 16)
	go func() {
		sc := bufio.NewScanner(sseResp.Body)
		for sc.Scan() {
			line := sc.Text()
			if strings.HasPrefix(line, "event:") {
				sseEvents <- strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			}
		}
	}()

	// Wait for initial connected event
	select {
	case ev := <-sseEvents:
		if ev != "connected" {
			t.Fatalf("expected connected event, got %q", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SSE connected")
	}

	// 3. Assign T-004 to agent-webhook-bot via REST API
	assignBody, _ := json.Marshal(map[string]string{"agent_id": "agent-webhook-bot", "actor": "caleb"})
	resp, err := http.Post(apiServer.URL+"/api/v1/tasks/T-004/assign", "application/json", bytes.NewReader(assignBody))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("assign returned HTTP %d", resp.StatusCode)
	}

	// Verify webhook auto-claimed T-004!
	select {
	case tid := <-claimedViaWebhook:
		if tid != "T-004" {
			t.Fatalf("expected T-004 claimed via webhook, got %s", tid)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for webhook auto-claim")
	}

	// Confirm T-004 is now in_progress and claimed_by agent-webhook-bot
	var taskRes struct {
		Task model.Task `json:"task"`
	}
	getResp, err := http.Get(apiServer.URL + "/api/v1/tasks/T-004")
	if err != nil {
		t.Fatal(err)
	}
	defer getResp.Body.Close()
	if err := json.NewDecoder(getResp.Body).Decode(&taskRes); err != nil {
		t.Fatal(err)
	}
	if taskRes.Task.EffectiveStatus != model.StatusInProgress || taskRes.Task.ClaimedBy != "agent-webhook-bot" {
		t.Fatalf("expected T-004 auto-claimed into in_progress, got %+v", taskRes.Task)
	}

	// Confirm SSE delivered task.assigned and task.claimed
	seenAssigned := false
	seenClaimed := false
	deadline := time.After(2 * time.Second)
	for !(seenAssigned && seenClaimed) {
		select {
		case ev := <-sseEvents:
			if ev == "task.assigned" {
				seenAssigned = true
			}
			if ev == "task.claimed" {
				seenClaimed = true
			}
		case <-deadline:
			t.Fatalf("did not observe both SSE events (assigned=%v, claimed=%v)", seenAssigned, seenClaimed)
		}
	}
}

func TestMCPServerEndToEnd(t *testing.T) {
	dir := t.TempDir()
	_, err := store.InitProject(store.InitOptions{
		Dir:        dir,
		Title:      "MCP Integration Test",
		WithSample: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	t1, t2 := mcp.NewInMemoryTransports()
	srv := mcpserver.New(st)
	if _, err := srv.Connect(ctx, t1, nil); err != nil {
		t.Fatalf("server connect: %v", err)
	}

	client := mcp.NewClient(&mcp.Implementation{Name: "test-agent", Version: "1.0.0"}, nil)
	session, err := client.Connect(ctx, t2, nil)
	if err != nil {
		t.Fatalf("client connect: %v", err)
	}
	defer session.Close()

	// 1. Read canonical Agent Protocol Prompt resource
	res, err := session.ReadResource(ctx, &mcp.ReadResourceParams{URI: "pboard://protocol/prompt"})
	if err != nil {
		t.Fatalf("ReadResource prompt: %v", err)
	}
	if len(res.Contents) == 0 || !strings.Contains(res.Contents[0].Text, "YAML Frontmatter") {
		t.Fatalf("unexpected prompt resource content")
	}

	// 2. Call create_task with auto_claim=true (Requirement 9)
	callRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name: "create_task",
		Arguments: map[string]any{
			"goal_id":    "G-002",
			"title":      "MCP Autonomous Task",
			"created_by": "agent-mcp",
			"auto_claim": true,
			"priority":   "P1",
		},
	})
	if err != nil || callRes.IsError {
		t.Fatalf("create_task tool failed: err=%v res=%+v", err, callRes)
	}

	// 3. Call post_comm (Requirement 5)
	commRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name: "post_comm",
		Arguments: map[string]any{
			"from_agent": "agent-mcp",
			"to_agent":   "agent-frontend",
			"kind":       "handoff",
			"body":       "MCP task created and ready for coordination.",
		},
	})
	if err != nil || commRes.IsError {
		t.Fatalf("post_comm tool failed: err=%v res=%+v", err, commRes)
	}

	// 4. Call get_timeline (Requirement 8)
	tlRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name:      "get_timeline",
		Arguments: map[string]any{},
	})
	if err != nil || tlRes.IsError {
		t.Fatalf("get_timeline tool failed: err=%v res=%+v", err, tlRes)
	}

	// 5. Call create_goal (nested under G-002) & update_goal & create_task with parent_task
	childGoalRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name: "create_goal",
		Arguments: map[string]any{
			"id":          "G-010",
			"title":       "Nested Sub-Goal via MCP",
			"parent_goal": "G-002",
		},
	})
	if err != nil || childGoalRes.IsError {
		t.Fatalf("create_goal nested failed: err=%v res=%+v", err, childGoalRes)
	}

	updGoalRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name: "update_goal",
		Arguments: map[string]any{
			"goal_id":     "G-010",
			"parent_goal": "G-003",
			"status":      "active",
		},
	})
	if err != nil || updGoalRes.IsError {
		t.Fatalf("update_goal failed: err=%v res=%+v", err, updGoalRes)
	}

	subTaskRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name: "create_task",
		Arguments: map[string]any{
			"id":          "T-020",
			"parent_task": "T-002",
			"title":       "MCP Nested Sub-Task",
			"created_by":  "agent-mcp",
		},
	})
	if err != nil || subTaskRes.IsError {
		t.Fatalf("create_task with parent_task failed: err=%v res=%+v", err, subTaskRes)
	}

	treeRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name:      "get_tree",
		Arguments: map[string]any{},
	})
	if err != nil || treeRes.IsError {
		t.Fatalf("get_tree failed: err=%v res=%+v", err, treeRes)
	}

	// 6. Call save_architecture & get_architectures via MCP
	saveArchRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name: "save_architecture",
		Arguments: map[string]any{
			"id":      "arch-mcp",
			"title":   "MCP Architecture",
			"mermaid": "flowchart LR\n  A[\"Parser\"] --> B[\"MCP\"]",
			"nodes": map[string]any{
				"A": map[string]any{"label": "Parser", "tasks": []string{"T-001"}},
			},
		},
	})
	if err != nil || saveArchRes.IsError {
		t.Fatalf("save_architecture failed: err=%v res=%+v", err, saveArchRes)
	}
	getArchRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name:      "get_architectures",
		Arguments: map[string]any{},
	})
	if err != nil || getArchRes.IsError {
		t.Fatalf("get_architectures failed: err=%v res=%+v", err, getArchRes)
	}
}

func TestEmptyProjectReturnsEmptyArraysNeverNull(t *testing.T) {
	dir := t.TempDir()
	_, err := store.InitProject(store.InitOptions{
		Dir:        dir,
		Title:      "Brand New Empty Project",
		WithSample: false,
	})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	srv := server.New(st, server.Config{})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	checks := map[string][]string{
		"/api/v1/snapshot":                {"\"goals\":[]", "\"tasks\":[]", "\"comms\":[]"},
		"/api/v1/swimlanes?group_by=goal": {"\"lanes\":[]"},
		"/api/v1/graph/timeline":          {"\"nodes\":[]", "\"edges\":[]", "\"eras\":[]"},
	}
	for ep, mustContain := range checks {
		resp, err := http.Get(ts.URL + ep)
		if err != nil {
			t.Fatalf("GET %s failed: %v", ep, err)
		}
		var buf bytes.Buffer
		_, _ = buf.ReadFrom(resp.Body)
		resp.Body.Close()
		body := buf.String()
		for _, sub := range mustContain {
			if !strings.Contains(body, sub) {
				t.Fatalf("GET %s expected %s, got: %s", ep, sub, body)
			}
		}
	}
}
