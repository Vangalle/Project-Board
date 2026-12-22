package runner

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/store"
)

var (
	ErrAgentBusy      = errors.New("agent already has an active run")
	ErrUnsupportedEng = errors.New("agent engine must be 'codex' or 'pi'")
	ErrBinaryMissing  = errors.New("agent CLI binary not found on this machine")
)

type activeProc struct {
	runID  string
	cancel context.CancelFunc
	cmd    *exec.Cmd
}

// Manager supervises live codex and pi subprocesses, streams structured JSONL logs over SSE,
// enforces single-run concurrency per agent, manages isolated worktrees, and runs Merge Agents.
type Manager struct {
	store *store.Store

	mu      sync.RWMutex
	active  map[string]*activeProc // agentID -> running proc
	runs    []*model.AgentRun
	runByID map[string]*model.AgentRun
	seq     int64
	maxRuns int
}

// NewManager creates a Manager subscribed to store assignment events.
func NewManager(s *store.Store) *Manager {
	m := &Manager{
		store:   s,
		active:  make(map[string]*activeProc),
		runByID: make(map[string]*model.AgentRun),
		maxRuns: 100,
	}
	s.Subscribe(m.onStoreEvent)
	return m
}

// onStoreEvent automatically claims & launches codex/pi when a task is assigned to an
// auto_claim-enabled, unpaused agent configured with engine "codex" or "pi".
func (m *Manager) onStoreEvent(ev store.ChangeEvent) {
	if ev.Type != store.EventTaskAssigned || ev.AgentID == "" {
		return
	}
	task, ok := ev.Payload.(model.Task)
	if !ok {
		return
	}
	cfg, ok := m.findAgent(ev.AgentID)
	if !ok || !cfg.AutoClaim || cfg.Paused {
		return
	}
	if cfg.Engine != "codex" && cfg.Engine != "pi" {
		return
	}

	go func() {
		// Respect per-agent concurrency lock: never steal a second task while already running.
		m.mu.RLock()
		_, busy := m.active[cfg.ID]
		m.mu.RUnlock()
		if busy {
			return
		}
		// Atomically claim the task before launching codex/pi
		if _, err := m.store.ClaimTask(task.ID, cfg.ID, 0); err != nil {
			return
		}
		_, _ = m.StartTaskRun(cfg.ID, task.ID, "")
	}()
}

// PreviewResult returns the exact CLI command line and rendered prompt that would be launched.
type PreviewResult struct {
	AgentID   string   `json:"agent_id"`
	Engine    string   `json:"engine"`
	Runtime   string   `json:"runtime"`
	WSLDistro string   `json:"wsl_distro,omitempty"`
	Binary    string   `json:"binary"`
	WorkDir   string   `json:"work_dir"`
	Args      []string `json:"args"`
	Command   string   `json:"command"`
	Prompt    string   `json:"prompt"`
}

// resolveInvocation computes the executable, arguments, effective workDir, and prompt for either native or WSL runtime.
func (m *Manager) resolveInvocation(
	cfg model.AgentConfig,
	hostWorkDir, hostBoardDir, prompt string,
	requireBinary bool,
) (exe string, args []string, displayWorkDir string, err error) {
	rt := NormalizeRuntime(cfg.Runtime)

	if rt == "wsl" {
		wslWorkDir := WindowsToWSLPath(hostWorkDir)
		wslBoardDir := WindowsToWSLPath(hostBoardDir)
		targetBin := strings.TrimSpace(cfg.BinaryPath)
		if targetBin == "" {
			targetBin = cfg.Engine
		}
		engineArgs := buildEngineArgs(cfg, wslWorkDir, wslBoardDir, prompt)
		if requireBinary {
			if HostOS() != "windows" {
				return "", nil, wslWorkDir, fmt.Errorf("%w: WSL runtime requires Windows host (current host: %s)", ErrBinaryMissing, HostOS())
			}
			probe := ProbeWSLEngine(cfg.Engine, cfg.WSLDistro, cfg.BinaryPath)
			if !probe.Available {
				return "", nil, wslWorkDir, fmt.Errorf("%w: %s in WSL (%s)", ErrBinaryMissing, cfg.Engine, probe.Error)
			}
			targetBin = probe.Path
		}
		wslExe, wslArgs := BuildWSLInvocation(cfg.WSLDistro, wslWorkDir, targetBin, engineArgs)
		return wslExe, wslArgs, wslWorkDir, nil
	}

	bin, found := ResolveBinary(cfg.Engine, cfg.BinaryPath)
	if !found {
		if requireBinary {
			return "", nil, hostWorkDir, fmt.Errorf("%w: %s (native)", ErrBinaryMissing, cfg.Engine)
		}
		bin = cfg.Engine
	}
	engineArgs := buildEngineArgs(cfg, hostWorkDir, hostBoardDir, prompt)
	return bin, engineArgs, hostWorkDir, nil
}

// PreviewTaskRun builds the command & prompt without executing anything.
func (m *Manager) PreviewTaskRun(agentID, taskID, extraPrompt string) (PreviewResult, error) {
	cfg, ok := m.findAgent(agentID)
	if !ok {
		return PreviewResult{}, fmt.Errorf("%w: agent %s", store.ErrNotFound, agentID)
	}
	if cfg.Engine != "codex" && cfg.Engine != "pi" {
		return PreviewResult{}, ErrUnsupportedEng
	}
	snap := m.store.Snapshot()
	hostWorkDir := snap.Project.ResolvedScope
	if cfg.Isolation == "worktree" {
		hostWorkDir = WorktreePath(snap.Project.ResolvedGit, cfg.ID)
	}
	prompt := m.buildTaskPrompt(snap, cfg, taskID, extraPrompt, hostWorkDir)
	exe, args, effWorkDir, err := m.resolveInvocation(cfg, hostWorkDir, snap.Project.ResolvedBoard, prompt, false)
	if err != nil {
		return PreviewResult{}, err
	}
	return PreviewResult{
		AgentID:   cfg.ID,
		Engine:    cfg.Engine,
		Runtime:   NormalizeRuntime(cfg.Runtime),
		WSLDistro: cfg.WSLDistro,
		Binary:    exe,
		WorkDir:   effWorkDir,
		Args:      args,
		Command:   formatShellPreview(exe, args),
		Prompt:    prompt,
	}, nil
}

// StartTaskRun launches codex or pi for a specific task (or custom prompt if taskID is empty).
func (m *Manager) StartTaskRun(agentID, taskID, customPrompt string) (model.AgentRun, error) {
	cfg, ok := m.findAgent(agentID)
	if !ok {
		return model.AgentRun{}, fmt.Errorf("%w: agent %s", store.ErrNotFound, agentID)
	}
	if cfg.Engine != "codex" && cfg.Engine != "pi" {
		return model.AgentRun{}, ErrUnsupportedEng
	}

	snap := m.store.Snapshot()
	hostWorkDir := snap.Project.ResolvedScope
	sourceBranch := ""

	if cfg.Isolation == "worktree" {
		wt, err := EnsureWorktree(snap.Project.ResolvedGit, cfg.ID, cfg.BaseBranch)
		if err != nil {
			return model.AgentRun{}, fmt.Errorf("prepare worktree: %w", err)
		}
		hostWorkDir = wt.Path
		sourceBranch = wt.Branch
		m.store.PublishEvent(store.ChangeEvent{
			Type:     store.EventWorktreeSync,
			EntityID: cfg.ID,
			AgentID:  cfg.ID,
			Payload:  wt,
		})
	}

	mode := "task"
	if taskID == "" {
		mode = "custom"
	}
	prompt := m.buildTaskPrompt(snap, cfg, taskID, customPrompt, hostWorkDir)
	exe, args, displayWorkDir, err := m.resolveInvocation(cfg, hostWorkDir, snap.Project.ResolvedBoard, prompt, true)
	if err != nil {
		return model.AgentRun{}, err
	}

	return m.launch(cfg, exe, args, hostWorkDir, displayWorkDir, mode, taskID, sourceBranch, cfg.BaseBranch, prompt, nil)
}

// StartMergeRun launches a designated Merge Agent (codex or pi) in the main repository
// to merge sourceAgentID's worktree branch into targetBranch, resolve conflicts, verify, and optionally clean up.
func (m *Manager) StartMergeRun(sourceAgentID, mergerAgentID, targetBranch string, autoCleanAfter bool) (model.AgentRun, error) {
	snap := m.store.Snapshot()
	repoDir := snap.Project.ResolvedGit
	if !IsGitRepo(repoDir) {
		return model.AgentRun{}, fmt.Errorf("project scope %s is not a git repository", repoDir)
	}

	if strings.TrimSpace(targetBranch) == "" {
		targetBranch = DetectBaseBranch(repoDir)
	}
	wt := InspectWorktree(repoDir, sourceAgentID, targetBranch)
	if !wt.Exists {
		return model.AgentRun{}, fmt.Errorf("no active worktree found for agent %s", sourceAgentID)
	}

	// Locate merger agent (explicit ID, or first agent marked is_merger=true, or first codex/pi agent)
	var mergerCfg model.AgentConfig
	found := false
	if mergerAgentID != "" {
		mergerCfg, found = m.findAgent(mergerAgentID)
	}
	if !found {
		for _, a := range snap.Project.Agents {
			if a.IsMerger && (a.Engine == "codex" || a.Engine == "pi") {
				mergerCfg = a
				found = true
				break
			}
		}
	}
	if !found {
		return model.AgentRun{}, fmt.Errorf("%w: no Merge Agent configured (add an agent with is_merger=true and engine codex/pi)", store.ErrNotFound)
	}
	if mergerCfg.Engine != "codex" && mergerCfg.Engine != "pi" {
		return model.AgentRun{}, ErrUnsupportedEng
	}

	prompt := m.buildMergePrompt(snap, sourceAgentID, wt, targetBranch)
	exe, args, displayWorkDir, err := m.resolveInvocation(mergerCfg, repoDir, snap.Project.ResolvedBoard, prompt, true)
	if err != nil {
		return model.AgentRun{}, err
	}

	onFinish := func(run *model.AgentRun) {
		if run.Status == "succeeded" {
			_, _ = m.store.PostComm(store.PostCommInput{
				FromAgent: mergerCfg.ID,
				ToAgent:   "*",
				Kind:      model.CommUpdate,
				Body:      fmt.Sprintf("Merge Agent **%s** 已完成分支 `%s` → `%s` 合并。\n\n%s", mergerCfg.ID, wt.Branch, targetBranch, truncateStr(run.LastMessage, 600)),
			})
			if autoCleanAfter {
				_ = CleanWorktree(repoDir, sourceAgentID, true)
			}
		}
		m.store.PublishEvent(store.ChangeEvent{
			Type:     store.EventWorktreeSync,
			EntityID: sourceAgentID,
			AgentID:  sourceAgentID,
			Payload:  InspectWorktree(repoDir, sourceAgentID, targetBranch),
		})
	}

	return m.launch(mergerCfg, exe, args, repoDir, displayWorkDir, "merge", "", wt.Branch, targetBranch, prompt, onFinish)
}

func (m *Manager) launch(
	cfg model.AgentConfig,
	bin string,
	args []string,
	hostWorkDir, displayWorkDir, mode, taskID, sourceBranch, targetBranch, prompt string,
	onFinish func(*model.AgentRun),
) (model.AgentRun, error) {
	m.mu.Lock()
	if _, busy := m.active[cfg.ID]; busy {
		m.mu.Unlock()
		return model.AgentRun{}, fmt.Errorf("%w: %s", ErrAgentBusy, cfg.ID)
	}

	m.seq++
	runID := fmt.Sprintf("RUN-%04d", m.seq)
	now := time.Now().UTC()

	timeout := time.Duration(cfg.TimeoutSeconds) * time.Second
	if timeout <= 0 {
		timeout = 10 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)

	cmd := exec.CommandContext(ctx, bin, args...)
	if NormalizeRuntime(cfg.Runtime) != "wsl" {
		cmd.Dir = hostWorkDir
	}
	cmd.Env = append(os.Environ(), "PATH="+EnrichedPATH())
	configureProcessGroup(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		m.mu.Unlock()
		return model.AgentRun{}, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		cancel()
		m.mu.Unlock()
		return model.AgentRun{}, err
	}

	run := &model.AgentRun{
		ID:           runID,
		AgentID:      cfg.ID,
		Engine:       cfg.Engine,
		Runtime:      NormalizeRuntime(cfg.Runtime),
		WSLDistro:    cfg.WSLDistro,
		Mode:         mode,
		TaskID:       taskID,
		SourceBranch: sourceBranch,
		TargetBranch: targetBranch,
		WorkDir:      displayWorkDir,
		Command:      formatShellPreview(bin, args),
		Prompt:       prompt,
		Status:       "running",
		StartedAt:    now,
		Events:       []model.AgentRunEvent{},
	}

	if err := cmd.Start(); err != nil {
		cancel()
		m.mu.Unlock()
		return model.AgentRun{}, fmt.Errorf("start %s: %w", cfg.Engine, err)
	}

	m.active[cfg.ID] = &activeProc{runID: runID, cancel: cancel, cmd: cmd}
	m.runs = append(m.runs, run)
	m.runByID[runID] = run
	if len(m.runs) > m.maxRuns {
		evicted := m.runs[0]
		delete(m.runByID, evicted.ID)
		m.runs = m.runs[1:]
	}
	snapCopy := cloneRunSummary(run)
	m.mu.Unlock()

	m.appendEvent(runID, "system", "info", fmt.Sprintf("Started %s [%s] (%s) in %s", cfg.Engine, run.Runtime, mode, displayWorkDir), run.Command)
	m.store.PublishEvent(store.ChangeEvent{
		Type:     store.EventAgentRunStart,
		EntityID: runID,
		AgentID:  cfg.ID,
		Payload:  snapCopy,
	})

	go m.supervise(ctx, cancel, runID, cfg, cmd, stdout, stderr, onFinish)

	return snapCopy, nil
}

func (m *Manager) supervise(
	ctx context.Context,
	cancel context.CancelFunc,
	runID string,
	cfg model.AgentConfig,
	cmd *exec.Cmd,
	stdout, stderr io.ReadCloser,
	onFinish func(*model.AgentRun),
) {
	defer cancel()

	var streamErr string
	var streamErrMu sync.Mutex
	var wg sync.WaitGroup

	readPipe := func(r io.ReadCloser, streamName string) {
		defer wg.Done()
		sc := bufio.NewScanner(r)
		sc.Buffer(make([]byte, 0, 64*1024), 2*1024*1024)
		for sc.Scan() {
			line := sc.Text()
			if strings.TrimSpace(line) == "" {
				continue
			}
			kind, summary, isErr, msgText := parseEngineLine(cfg.Engine, streamName, line)
			if isErr {
				streamErrMu.Lock()
				if streamErr == "" {
					streamErr = summary
				}
				streamErrMu.Unlock()
			}
			if msgText != "" {
				m.mu.Lock()
				if rObj := m.runByID[runID]; rObj != nil {
					rObj.LastMessage = msgText
				}
				m.mu.Unlock()
			}
			m.appendEvent(runID, streamName, kind, summary, line)
		}
	}

	wg.Add(2)
	go readPipe(stdout, "stdout")
	go readPipe(stderr, "stderr")
	wg.Wait()

	waitErr := cmd.Wait()
	fin := time.Now().UTC()

	m.mu.Lock()
	delete(m.active, cfg.ID)
	run := m.runByID[runID]
	if run != nil {
		run.FinishedAt = &fin
		run.DurationMs = fin.Sub(run.StartedAt).Milliseconds()
		if run.Status == "stopped" {
			// Keep stopped status
		} else if waitErr != nil {
			run.Status = "failed"
			if exitErr, ok := waitErr.(*exec.ExitError); ok {
				run.ExitCode = exitErr.ExitCode()
			} else {
				run.ExitCode = -1
			}
			if ctx.Err() == context.DeadlineExceeded {
				run.Error = "execution timed out"
			} else if streamErr != "" {
				run.Error = streamErr
			} else {
				run.Error = waitErr.Error()
			}
		} else if streamErr != "" {
			// Per code-mate-pi skill: Pi can report errors in JSONL stream even with exit code 0
			run.Status = "failed"
			run.Error = streamErr
		} else {
			run.Status = "succeeded"
			run.ExitCode = 0
		}
	}
	finishedCopy := cloneRunSummary(run)
	m.mu.Unlock()

	if run != nil {
		m.appendEvent(runID, "system", "info",
			fmt.Sprintf("Finished status=%s exit=%d duration=%dms", finishedCopy.Status, finishedCopy.ExitCode, finishedCopy.DurationMs), "")
		if onFinish != nil {
			onFinish(&finishedCopy)
		}
		// Refresh board & worktree status after agent finishes
		_, _ = m.store.ReloadAndNotify()
		m.store.PublishEvent(store.ChangeEvent{
			Type:     store.EventAgentRunEnd,
			EntityID: runID,
			AgentID:  cfg.ID,
			Payload:  finishedCopy,
		})
	}
}

// StopAgent terminates any running subprocess for agentID.
func (m *Manager) StopAgent(agentID string, releaseTask bool) (model.AgentRun, error) {
	m.mu.Lock()
	proc, ok := m.active[agentID]
	if !ok {
		m.mu.Unlock()
		return model.AgentRun{}, fmt.Errorf("%w: no active run for agent %s", store.ErrNotFound, agentID)
	}
	run := m.runByID[proc.runID]
	taskID := ""
	if run != nil {
		run.Status = "stopped"
		run.Error = "stopped by user"
		taskID = run.TaskID
	}
	killProcessTree(proc.cmd)
	proc.cancel()
	copyRun := cloneRunSummary(run)
	m.mu.Unlock()

	if releaseTask && taskID != "" {
		_, _ = m.store.ReleaseTask(taskID, agentID, "在控制面板中手动停止进程并释放认领")
	}
	return copyRun, nil
}

// ActiveStatus returns agentID -> active run summary for real-time panel display.
func (m *Manager) ActiveStatus() map[string]model.AgentRun {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make(map[string]model.AgentRun, len(m.active))
	for aid, proc := range m.active {
		if r := m.runByID[proc.runID]; r != nil {
			out[aid] = cloneRunSummary(r)
		}
	}
	return out
}

// ListRuns returns recent runs (newest first, without bulky full event arrays).
func (m *Manager) ListRuns(limit int) []model.AgentRun {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if limit <= 0 || limit > len(m.runs) {
		limit = len(m.runs)
	}
	out := make([]model.AgentRun, 0, limit)
	for i := len(m.runs) - 1; i >= 0 && len(out) < limit; i-- {
		out = append(out, cloneRunSummary(m.runs[i]))
	}
	return out
}

// GetRun returns full details including all streamed events for a specific run ID.
func (m *Manager) GetRun(runID string) (model.AgentRun, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	r, ok := m.runByID[runID]
	if !ok {
		return model.AgentRun{}, false
	}
	cp := *r
	cp.Events = append([]model.AgentRunEvent{}, r.Events...)
	cp.EventCount = len(r.Events)
	return cp, true
}

func (m *Manager) appendEvent(runID, stream, kind, summary, raw string) {
	m.mu.Lock()
	r := m.runByID[runID]
	if r == nil {
		m.mu.Unlock()
		return
	}
	ev := model.AgentRunEvent{
		Seq:       len(r.Events) + 1,
		Timestamp: time.Now().UTC(),
		Stream:    stream,
		Kind:      kind,
		Summary:   summary,
		Raw:       raw,
	}
	r.Events = append(r.Events, ev)
	// Cap in-memory events per run to 1500 lines to keep memory low
	if len(r.Events) > 1500 {
		r.Events = r.Events[len(r.Events)-1500:]
	}
	r.EventCount = len(r.Events)
	agentID := r.AgentID
	m.mu.Unlock()

	m.store.PublishEvent(store.ChangeEvent{
		Type:     store.EventAgentRunLog,
		EntityID: runID,
		AgentID:  agentID,
		Payload: map[string]any{
			"run_id": runID,
			"event":  ev,
		},
	})
}

func (m *Manager) findAgent(agentID string) (model.AgentConfig, bool) {
	snap := m.store.Snapshot()
	for _, a := range snap.Project.Agents {
		if a.ID == agentID {
			return a, true
		}
	}
	return model.AgentConfig{}, false
}

func buildEngineArgs(cfg model.AgentConfig, workDir, boardDir, prompt string) []string {
	switch cfg.Engine {
	case "codex":
		sandbox := cfg.Sandbox
		if sandbox == "" {
			sandbox = "workspace-write"
		}
		args := []string{
			"exec",
			"--json",
			"--ephemeral",
			"-C", workDir,
			"-s", sandbox,
			"--skip-git-repo-check",
		}
		if boardDir != "" && boardDir != workDir {
			args = append(args, "--add-dir", boardDir)
		}
		if strings.TrimSpace(cfg.Model) != "" {
			args = append(args, "-m", strings.TrimSpace(cfg.Model))
		}
		args = append(args, prompt)
		return args

	case "pi":
		args := []string{"--mode", "json", "--no-session"}
		if strings.TrimSpace(cfg.Provider) != "" {
			args = append(args, "--provider", strings.TrimSpace(cfg.Provider))
		}
		if strings.TrimSpace(cfg.Model) != "" {
			args = append(args, "--model", strings.TrimSpace(cfg.Model))
		}
		if strings.TrimSpace(cfg.Tools) != "" {
			args = append(args, "--tools", strings.TrimSpace(cfg.Tools))
		}
		if strings.TrimSpace(cfg.Thinking) != "" {
			args = append(args, "--thinking", strings.TrimSpace(cfg.Thinking))
		}
		if strings.TrimSpace(cfg.SystemPromptAppend) != "" {
			args = append(args, "--append-system-prompt", strings.TrimSpace(cfg.SystemPromptAppend))
		}
		args = append(args, prompt)
		return args
	default:
		return nil
	}
}

func (m *Manager) buildTaskPrompt(snap model.BoardSnapshot, cfg model.AgentConfig, taskID, customPrompt, hostWorkDir string) string {
	isWSL := NormalizeRuntime(cfg.Runtime) == "wsl"
	adaptPath := func(p string) string {
		if isWSL {
			return WindowsToWSLPath(p)
		}
		return p
	}
	workDir := adaptPath(hostWorkDir)
	boardDir := adaptPath(snap.Project.ResolvedBoard)

	var b strings.Builder
	b.WriteString(fmt.Sprintf("你是 Project-Board 协同项目「%s」中的 Agent `%s`（角色：%s，运行环境：%s）。\n", snap.Project.Title, cfg.ID, cfg.Role, NormalizeRuntime(cfg.Runtime)))
	b.WriteString(fmt.Sprintf("当前工作目录：%s\n看板数据目录：%s\n\n", workDir, boardDir))

	if cfg.SystemPromptAppend != "" && cfg.Engine == "codex" {
		b.WriteString("## 角色附加约束\n" + cfg.SystemPromptAppend + "\n\n")
	}

	if taskID != "" {
		for _, t := range snap.Tasks {
			if t.ID == taskID {
				b.WriteString(fmt.Sprintf("## 当前指派任务：%s — %s\n", t.ID, t.Title))
				b.WriteString(fmt.Sprintf("- 任务文件：`%s`\n- 所属分目标：%s (%s)\n- 优先级：%s\n\n", adaptPath(t.FilePath), t.GoalID, t.GoalTitle, t.Priority))
				b.WriteString(t.Body + "\n\n")
				break
			}
		}
		// Include recent comms referencing this task or addressed to this agent
		var related []string
		for _, c := range snap.Comms {
			if c.TaskID == taskID || c.ToAgent == cfg.ID {
				related = append(related, fmt.Sprintf("- [%s] %s -> %s (%s): %s", c.CreatedAt.Format("01-02 15:04"), c.FromAgent, c.ToAgent, c.Kind, c.Body))
				if len(related) >= 5 {
					break
				}
			}
		}
		if len(related) > 0 {
			b.WriteString("## 相关协作消息\n" + strings.Join(related, "\n") + "\n\n")
		}
	}

	if strings.TrimSpace(customPrompt) != "" {
		b.WriteString("## 补充指令\n" + strings.TrimSpace(customPrompt) + "\n\n")
	}

	b.WriteString("## 执行与回填要求（必须遵守）\n")
	b.WriteString("1. 在当前工作目录中完成代码修改并运行必要的测试/构建验证。\n")
	if cfg.Isolation == "worktree" {
		b.WriteString(fmt.Sprintf("2. 你正在独立隔离分支 `%s` 上工作，完成后请执行 `git add` & `git commit` 提交（commit message 请包含任务 ID）。\n", WorktreeBranch(cfg.ID)))
	} else {
		b.WriteString("2. 改动完成后建议提交 git commit（commit message 包含任务 ID）。\n")
	}
	b.WriteString("3. 务必更新任务文件的进度日志、回填 `code_files` 与 `git_commits`（若任务验收通过可将 `status` 改为 `completed`），或通过 `pboard` CLI / MCP 工具同步状态。\n")
	return b.String()
}

func (m *Manager) buildMergePrompt(snap model.BoardSnapshot, sourceAgentID string, wt model.WorktreeStatus, targetBranch string) string {
	var b strings.Builder
	b.WriteString(fmt.Sprintf("你是项目「%s」的 **Merge 合并协调 Agent**。\n", snap.Project.Title))
	b.WriteString(fmt.Sprintf("请将隔离工作分支 `%s`（来自 Agent `%s`）安全、干净地合并到目标主分支 `%s`。\n\n", wt.Branch, sourceAgentID, targetBranch))
	b.WriteString("## 分支状态摘要\n")
	b.WriteString(fmt.Sprintf("- 源分支：`%s`（领先 %d commits，落后 %d commits）\n", wt.Branch, wt.AheadCommits, wt.BehindCommits))
	b.WriteString(fmt.Sprintf("- 目标分支：`%s`\n", targetBranch))
	b.WriteString(fmt.Sprintf("- 预检合并状态：`%s`\n", wt.MergeStatus))
	if len(wt.ChangedFiles) > 0 {
		b.WriteString("- 涉及文件：\n")
		for _, f := range wt.ChangedFiles {
			b.WriteString("  - `" + f + "`\n")
		}
	}
	if wt.ConflictInfo != "" {
		b.WriteString("\n## 预检冲突线索\n```\n" + truncateStr(wt.ConflictInfo, 1200) + "\n```\n")
	}
	b.WriteString("\n## 合并执行步骤\n")
	b.WriteString(fmt.Sprintf("1. 确认当前仓库处于 `%s` 分支且工作区干净。\n", targetBranch))
	b.WriteString(fmt.Sprintf("2. 执行 `git merge --no-ff %s`；如遇冲突，结合上下文语义完整解决所有冲突，严禁暴力丢弃任一方有效改动。\n", wt.Branch))
	b.WriteString("3. 合并后运行项目构建与测试（如 `go test ./...` / `pnpm build`），确认零编译错误且测试通过。\n")
	b.WriteString("4. 提交最终合并 commit，并在最后简要总结：合并了哪些改动、解决了哪些冲突（如有）、验证命令结果。\n")
	return b.String()
}

// parseEngineLine parses JSONL output from pi (--mode json) or codex (exec --json) into human-readable events.
func parseEngineLine(engine, streamName, line string) (kind, summary string, isErr bool, finalMsg string) {
	if streamName == "stderr" {
		return "raw", line, false, ""
	}
	var obj map[string]any
	if err := json.Unmarshal([]byte(line), &obj); err != nil {
		return "raw", line, false, ""
	}

	evType, _ := obj["type"].(string)
	lowerType := strings.ToLower(evType)

	// Detect error events (critical for Pi JSONL error detection!)
	if lowerType == "error" || lowerType == "turn.failed" || obj["error"] != nil {
		errMsg := extractString(obj, "message", "error")
		if errMsg == "" {
			errMsg = line
		}
		return "error", errMsg, true, ""
	}

	if engine == "pi" {
		switch evType {
		case "tool_execution_start", "tool_call":
			toolName := extractString(obj, "toolName", "name", "tool")
			return "tool", fmt.Sprintf("[tool] %s", toolName), false, ""
		case "tool_execution_end", "tool_result":
			toolName := extractString(obj, "toolName", "name", "tool")
			if isErrBool, _ := obj["isError"].(bool); isErrBool {
				return "error", fmt.Sprintf("[tool error] %s", toolName), true, ""
			}
			return "tool", fmt.Sprintf("[tool done] %s", toolName), false, ""
		case "message_end", "assistant_message", "turn_end":
			if txt := extractNestedText(obj); txt != "" {
				return "message", truncateStr(txt, 260), false, txt
			}
		case "message_update":
			if delta := extractNestedText(obj); delta != "" {
				return "message", truncateStr(delta, 200), false, ""
			}
		}
	}

	if engine == "codex" {
		switch evType {
		case "item.completed", "item.started":
			if item, ok := obj["item"].(map[string]any); ok {
				itemType, _ := item["type"].(string)
				if itemType == "agent_message" || itemType == "message" {
					txt := extractString(item, "text", "content")
					if txt != "" {
						return "message", truncateStr(txt, 260), false, txt
					}
				}
				if itemType == "command_execution" {
					cmdStr := extractString(item, "command")
					return "tool", fmt.Sprintf("[bash] %s", truncateStr(cmdStr, 140)), false, ""
				}
				if itemType == "file_change" {
					return "tool", "[file_change] updated workspace files", false, ""
				}
				if itemType != "" {
					return "info", fmt.Sprintf("[%s] %s", evType, itemType), false, ""
				}
			}
		case "thread.started", "turn.started", "turn.completed":
			return "info", fmt.Sprintf("[%s]", evType), false, ""
		}
	}

	if evType != "" {
		return "info", fmt.Sprintf("[%s] %s", evType, truncateStr(line, 160)), false, ""
	}
	return "raw", truncateStr(line, 200), false, ""
}

func extractString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			switch val := v.(type) {
			case string:
				if strings.TrimSpace(val) != "" {
					return strings.TrimSpace(val)
				}
			case map[string]any:
				if s := extractString(val, "message", "text", "name"); s != "" {
					return s
				}
			}
		}
	}
	return ""
}

func extractNestedText(m map[string]any) string {
	if msg, ok := m["message"].(map[string]any); ok {
		if content, ok := msg["content"].([]any); ok {
			var parts []string
			for _, item := range content {
				if cm, ok := item.(map[string]any); ok {
					if t, _ := cm["text"].(string); t != "" {
						parts = append(parts, t)
					}
				}
			}
			if len(parts) > 0 {
				return strings.Join(parts, "\n")
			}
		}
		if s, ok := msg["content"].(string); ok && s != "" {
			return s
		}
	}
	if ev, ok := m["assistantMessageEvent"].(map[string]any); ok {
		if d, ok := ev["delta"].(string); ok && d != "" {
			return d
		}
	}
	return extractString(m, "text", "delta")
}

func cloneRunSummary(r *model.AgentRun) model.AgentRun {
	if r == nil {
		return model.AgentRun{}
	}
	cp := *r
	cp.Events = nil
	cp.EventCount = len(r.Events)
	return cp
}

func formatShellPreview(bin string, args []string) string {
	parts := make([]string, 0, len(args)+1)
	parts = append(parts, bin)
	for i, a := range args {
		// Shorten huge final prompt argument in shell preview
		if i == len(args)-1 && len(a) > 90 {
			a = a[:90] + "..."
		}
		if strings.ContainsAny(a, " \t\n\"'") {
			parts = append(parts, fmt.Sprintf("%q", a))
		} else {
			parts = append(parts, a)
		}
	}
	return strings.Join(parts, " ")
}

func truncateStr(s string, max int) string {
	s = strings.TrimSpace(s)
	if len(s) <= max {
		return s
	}
	return s[:max] + "..."
}
