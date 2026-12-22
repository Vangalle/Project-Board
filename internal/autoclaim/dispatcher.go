package autoclaim

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/store"
)

// Dispatcher reacts to task assignment events and wakes up or notifies the target agent
// via configured local command or HTTP webhook, while always keeping SSE/file-based claiming active.
type Dispatcher struct {
	store  *store.Store
	apiURL string

	mu      sync.RWMutex
	history []model.DispatchRecord
	seq     int64
	maxHist int
}

// NewDispatcher creates an auto-claim dispatcher wired to s.
func NewDispatcher(s *store.Store, apiURL string) *Dispatcher {
	d := &Dispatcher{
		store:   s,
		apiURL:  strings.TrimRight(apiURL, "/"),
		maxHist: 200,
	}
	s.Subscribe(d.HandleEvent)
	return d
}

// SetAPIURL updates the externally reachable API base URL passed to command/webhook templates.
func (d *Dispatcher) SetAPIURL(apiURL string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.apiURL = strings.TrimRight(apiURL, "/")
}

// HandleEvent reacts to store.EventTaskAssigned.
func (d *Dispatcher) HandleEvent(ev store.ChangeEvent) {
	if ev.Type != store.EventTaskAssigned || ev.AgentID == "" {
		return
	}
	task, ok := ev.Payload.(model.Task)
	if !ok {
		return
	}
	d.Dispatch(task, ev.AgentID)
}

// Dispatch triggers the configured auto-claim mechanism for agentID on task.
func (d *Dispatcher) Dispatch(task model.Task, agentID string) model.DispatchRecord {
	snap := d.store.Snapshot()
	var agentCfg *model.AgentConfig
	for i := range snap.Project.Agents {
		if snap.Project.Agents[i].ID == agentID {
			cfg := snap.Project.Agents[i]
			agentCfg = &cfg
			break
		}
	}

	now := time.Now().UTC()
	rec := model.DispatchRecord{
		ID:          d.nextID(),
		TaskID:      task.ID,
		AgentID:     agentID,
		Method:      "sse_only",
		Status:      "queued",
		TriggeredAt: now,
	}

	if agentCfg == nil || !agentCfg.AutoClaim || agentCfg.Trigger.Type == "" || agentCfg.Trigger.Type == "none" {
		d.record(rec)
		return rec
	}

	switch strings.ToLower(agentCfg.Trigger.Type) {
	case "command":
		rec.Method = "command"
		rec.Status = "triggered"
		d.record(rec)
		go d.runCommand(rec.ID, snap.Project, task, *agentCfg)

	case "webhook":
		rec.Method = "webhook"
		rec.Status = "triggered"
		d.record(rec)
		go d.runWebhook(rec.ID, snap.Project, task, *agentCfg)

	default:
		d.record(rec)
	}
	return rec
}

func (d *Dispatcher) runCommand(recID string, proj model.ProjectIndex, task model.Task, cfg model.AgentConfig) {
	timeout := time.Duration(cfg.Trigger.TimeoutSeconds) * time.Second
	if timeout <= 0 {
		timeout = 30 * time.Second
	}

	d.mu.RLock()
	apiURL := d.apiURL
	d.mu.RUnlock()

	rendered := renderTemplate(cfg.Trigger.Command, map[string]string{
		"{{task_id}}":     task.ID,
		"{{task_title}}":  task.Title,
		"{{task_file}}":   task.FilePath,
		"{{goal_id}}":     task.GoalID,
		"{{agent_id}}":    cfg.ID,
		"{{project_dir}}": proj.ResolvedScope,
		"{{board_dir}}":   proj.ResolvedBoard,
		"{{index_file}}":  proj.IndexFilePath,
		"{{api_url}}":     apiURL,
	})

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	var cmd *exec.Cmd
	if runtime.GOOS == "windows" {
		cmd = exec.CommandContext(ctx, "cmd", "/C", rendered)
	} else {
		cmd = exec.CommandContext(ctx, "sh", "-c", rendered)
	}
	cmd.Dir = proj.ResolvedScope
	out, err := cmd.CombinedOutput()

	fin := time.Now().UTC()
	output := string(out)
	if len(output) > 4096 {
		output = output[:4096] + "\n...(truncated)"
	}
	if err != nil {
		d.update(recID, "failed", output, err.Error(), &fin)
		return
	}
	d.update(recID, "succeeded", output, "", &fin)
}

func (d *Dispatcher) runWebhook(recID string, proj model.ProjectIndex, task model.Task, cfg model.AgentConfig) {
	timeout := time.Duration(cfg.Trigger.TimeoutSeconds) * time.Second
	if timeout <= 0 {
		timeout = 15 * time.Second
	}

	d.mu.RLock()
	apiURL := d.apiURL
	d.mu.RUnlock()

	payload := map[string]any{
		"event":       "task.assigned",
		"agent_id":    cfg.ID,
		"task":        task,
		"project_id":  proj.ID,
		"project_dir": proj.ResolvedScope,
		"index_file":  proj.IndexFilePath,
		"api_url":     apiURL,
		"claim_url":   fmt.Sprintf("%s/api/v1/tasks/%s/claim", apiURL, task.ID),
	}
	body, err := json.Marshal(payload)
	if err != nil {
		fin := time.Now().UTC()
		d.update(recID, "failed", "", err.Error(), &fin)
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.Trigger.WebhookURL, bytes.NewReader(body))
	if err != nil {
		fin := time.Now().UTC()
		d.update(recID, "failed", "", err.Error(), &fin)
		return
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range cfg.Trigger.Headers {
		req.Header.Set(k, v)
	}

	resp, err := http.DefaultClient.Do(req)
	fin := time.Now().UTC()
	if err != nil {
		d.update(recID, "failed", "", err.Error(), &fin)
		return
	}
	defer resp.Body.Close()

	respBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode >= 300 {
		d.update(recID, "failed", string(respBytes), fmt.Sprintf("webhook returned HTTP %d", resp.StatusCode), &fin)
		return
	}
	d.update(recID, "succeeded", string(respBytes), "", &fin)
}

// RecentDispatches returns the most recent dispatch records (newest first).
func (d *Dispatcher) RecentDispatches() []model.DispatchRecord {
	d.mu.RLock()
	defer d.mu.RUnlock()
	out := make([]model.DispatchRecord, len(d.history))
	for i := range d.history {
		out[len(d.history)-1-i] = d.history[i]
	}
	return out
}

func (d *Dispatcher) nextID() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.seq++
	return fmt.Sprintf("D-%05d", d.seq)
}

func (d *Dispatcher) record(rec model.DispatchRecord) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.history = append(d.history, rec)
	if len(d.history) > d.maxHist {
		d.history = d.history[len(d.history)-d.maxHist:]
	}
}

func (d *Dispatcher) update(id, status, output, errMsg string, fin *time.Time) {
	d.mu.Lock()
	defer d.mu.Unlock()
	for i := range d.history {
		if d.history[i].ID == id {
			d.history[i].Status = status
			d.history[i].Output = output
			d.history[i].Error = errMsg
			d.history[i].FinishedAt = fin
			return
		}
	}
}

func renderTemplate(tmpl string, vars map[string]string) string {
	out := tmpl
	for k, v := range vars {
		out = strings.ReplaceAll(out, k, v)
	}
	return out
}
