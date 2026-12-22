import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Edit3,
  Eye,
  GitBranch,
  GitMerge,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Square,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type {
  AgentConfig,
  AgentControlState,
  AgentRun,
  AgentRunEvent,
  G4Palette,
  ModelScanResult,
  PreviewRunResult,
  Task,
} from '../types';
import { formatDateTime, G4_PALETTES, optionClass } from '../utils/format';

interface Props {
  tasks: Task[];
  palette: G4Palette;
  onBoardRefresh: () => Promise<void>;
  onToast: (type: string, message: string) => void;
}

export const AgentControlPanel: React.FC<Props> = ({
  tasks,
  palette,
  onBoardRefresh,
  onToast,
}) => {
  const cfg = G4_PALETTES[palette];
  const optCls = optionClass(palette);

  const [state, setState] = useState<AgentControlState | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedRun, setSelectedRun] = useState<AgentRun | null>(null);
  const [logMode, setLogMode] = useState<'structured' | 'raw'>('structured');

  // Per-agent task selection & custom prompt
  const [taskChoice, setTaskChoice] = useState<Record<string, string>>({});
  const [customPrompt, setCustomPrompt] = useState<Record<string, string>>({});

  // Merge controls
  const [mergerChoice, setMergerChoice] = useState<string>('');
  const [autoCleanAfterMerge, setAutoCleanAfterMerge] = useState(true);

  // Modals
  const [editingAgent, setEditingAgent] = useState<AgentConfig | null>(null);
  const [isNewAgent, setIsNewAgent] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewRunResult | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const logEndRef = useRef<HTMLDivElement>(null);
  const selectedRunIdRef = useRef<string | null>(null);
  selectedRunIdRef.current = selectedRunId;

  const fetchControlState = useCallback(async () => {
    try {
      const data = await api.getAgentControl();
      setState(data);
      if (!mergerChoice) {
        const merger = data.agents.find((a) => a.is_merger) || data.agents[0];
        if (merger) setMergerChoice(merger.id);
      }
      if (!selectedRunIdRef.current && data.runs.length > 0) {
        setSelectedRunId(data.runs[0].id);
      }
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : '加载 Agent 控制状态失败');
    } finally {
      setLoading(false);
    }
  }, [mergerChoice, onToast]);

  const fetchRunDetail = useCallback(async (runId: string) => {
    try {
      const detail = await api.getRun(runId);
      setSelectedRun(detail);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void fetchControlState();
  }, [fetchControlState]);

  useEffect(() => {
    if (selectedRunId) {
      void fetchRunDetail(selectedRunId);
    }
  }, [selectedRunId, fetchRunDetail]);

  // Dedicated lightweight SSE subscription for live streaming console logs
  useEffect(() => {
    const es = new EventSource('/api/v1/events');

    es.addEventListener('agent.run.started', (evt) => {
      void fetchControlState();
      try {
        const parsed = JSON.parse((evt as MessageEvent).data || '{}');
        if (parsed.entity_id) {
          setSelectedRunId(parsed.entity_id);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('agent.run.log', (evt) => {
      try {
        const parsed = JSON.parse((evt as MessageEvent).data || '{}');
        const payload = parsed.payload as { run_id?: string; event?: AgentRunEvent } | undefined;
        if (payload?.run_id && payload.event && payload.run_id === selectedRunIdRef.current) {
          setSelectedRun((prev) => {
            if (!prev || prev.id !== payload.run_id) return prev;
            return {
              ...prev,
              events: [...(prev.events || []), payload.event!],
              event_count: (prev.event_count || 0) + 1,
            };
          });
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('agent.run.finished', (evt) => {
      void fetchControlState();
      void onBoardRefresh();
      try {
        const parsed = JSON.parse((evt as MessageEvent).data || '{}');
        if (parsed.entity_id && parsed.entity_id === selectedRunIdRef.current) {
          void fetchRunDetail(parsed.entity_id);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('worktree.updated', () => {
      void fetchControlState();
    });

    return () => es.close();
  }, [fetchControlState, fetchRunDetail, onBoardRefresh]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [selectedRun?.events?.length]);

  const handleRunAgent = async (agent: AgentConfig) => {
    const taskId = taskChoice[agent.id] || '';
    const prompt = customPrompt[agent.id] || '';
    if (!taskId && !prompt.trim()) {
      onToast('error', '请先选择一个任务，或输入自定义指令');
      return;
    }
    setBusyKey(`run:${agent.id}`);
    try {
      const run = await api.runAgent(agent.id, {
        task_id: taskId || undefined,
        prompt: prompt.trim() || undefined,
        claim: Boolean(taskId),
      });
      setSelectedRunId(run.id);
      onToast('agent.run.started', `已启动 ${agent.id} (${agent.engine}) · ${run.id}`);
      await fetchControlState();
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : '启动失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleStopAgent = async (agentId: string, releaseTask = false) => {
    setBusyKey(`stop:${agentId}`);
    try {
      await api.stopAgent(agentId, releaseTask);
      onToast('info', `已发送停止信号给 ${agentId}`);
      await fetchControlState();
      await onBoardRefresh();
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : '停止失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePreview = async (agent: AgentConfig) => {
    try {
      const res = await api.previewAgentRun(agent.id, {
        task_id: taskChoice[agent.id] || undefined,
        prompt: customPrompt[agent.id] || undefined,
      });
      setPreviewData(res);
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : '预览失败');
    }
  };

  const handleTogglePause = async (agent: AgentConfig) => {
    try {
      await api.pauseAgent(agent.id, !agent.paused);
      await fetchControlState();
      await onBoardRefresh();
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : '切换暂停状态失败');
    }
  };

  const handleDeleteAgent = async (agent: AgentConfig) => {
    if (!window.confirm(`确认从 index.md 删除 Agent ${agent.id}？`)) return;
    try {
      await api.deleteAgent(agent.id);
      await fetchControlState();
      await onBoardRefresh();
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : '删除失败');
    }
  };

  const handleMergeWorktree = async (sourceAgentId: string, mode: 'agent' | 'direct') => {
    setBusyKey(`merge:${sourceAgentId}`);
    try {
      const res = await api.mergeWorktree(sourceAgentId, {
        mode,
        merger_agent_id: mode === 'agent' ? mergerChoice || undefined : undefined,
        target_branch: state?.base_branch || undefined,
        auto_clean: autoCleanAfterMerge,
      });
      if (mode === 'agent' && res.run) {
        setSelectedRunId(res.run.id);
        onToast('agent.run.started', `已拉起 Merge Agent 合并 pboard/${sourceAgentId}`);
      } else {
        onToast('info', `分支 pboard/${sourceAgentId} 已快速合并至 ${state?.base_branch}`);
      }
      await fetchControlState();
      await onBoardRefresh();
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : '合并失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCleanWorktree = async (agentId: string) => {
    if (!window.confirm(`确认清理 ${agentId} 的隔离工作区与分支 pboard/${agentId}？未合并的改动将会丢弃。`)) return;
    setBusyKey(`clean:${agentId}`);
    try {
      await api.cleanWorktree(agentId, true);
      onToast('info', `已清理 ${agentId} 隔离 Worktree 与分支`);
      await fetchControlState();
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : '清理失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleEnsureWorktree = async (agentId: string) => {
    setBusyKey(`ensure:${agentId}`);
    try {
      await api.ensureWorktree(agentId, state?.base_branch || '');
      onToast('info', `已为 ${agentId} 初始化隔离 Worktree`);
      await fetchControlState();
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : '创建 Worktree 失败');
    } finally {
      setBusyKey(null);
    }
  };

  if (loading && !state) {
    return (
      <div className="h-full flex items-center justify-center font-mono-geek text-xs" style={{ color: cfg.textMuted }}>
        PROBING LOCAL CODEX &amp; PI ENGINES...
      </div>
    );
  }

  if (!state) return null;

  const openTasks = tasks.filter((t) => t.effective_status !== 'completed');
  const mergeEligibleAgents = state.agents.filter((a) => a.engine === 'codex' || a.engine === 'pi');
  const hostTag =
    state.host_os === 'windows' ? 'WIN' : state.host_os === 'darwin' ? 'MAC' : 'LINUX';

  const formatRuntimeBadge = (rt?: string, distro?: string) => {
    if (rt === 'wsl') {
      return distro ? `WSL:${distro}` : 'WSL';
    }
    return `NATIVE·${hostTag}`;
  };

  return (
    <div className="flex flex-col h-full overflow-hidden font-mono-geek">
      {/* Top Engine Probe & Action Bar */}
      <div
        className="shrink-0 px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 text-xs"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-bold tracking-wide" style={{ color: cfg.textPrimary }}>
            ENGINES //
          </span>
          {state.engines.map((eng) => {
            const key = `${eng.engine}-${eng.runtime}-${eng.wsl_distro || 'default'}`;
            const rtLabel =
              eng.runtime === 'wsl'
                ? eng.wsl_distro
                  ? `WSL:${eng.wsl_distro}`
                  : 'WSL'
                : hostTag;
            return (
              <div
                key={key}
                className="inline-flex items-center gap-2 px-2.5 py-1 border"
                style={{
                  backgroundColor: cfg.rootBg,
                  borderColor: eng.available ? `${cfg.success}66` : `${cfg.danger}66`,
                }}
                title={eng.path || eng.error}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: eng.available ? cfg.success : cfg.danger }}
                />
                <span className="font-bold uppercase" style={{ color: cfg.textPrimary }}>
                  {eng.engine}
                </span>
                <span
                  className="text-[10px] px-1 border"
                  style={{ borderColor: cfg.border, color: cfg.info }}
                >
                  {rtLabel}
                </span>
                <span style={{ color: eng.available ? cfg.successText : cfg.dangerText }}>
                  {eng.available ? eng.version || 'READY' : 'NOT_FOUND'}
                </span>
              </div>
            );
          })}
          <span className="text-[11px]" style={{ color: cfg.textMuted }}>
            GIT_BASE: <strong style={{ color: cfg.textSecondary }}>{state.is_git_repo ? state.base_branch : 'NO_GIT'}</strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => void fetchControlState()}
            className="p-1.5 border cursor-pointer hover:bg-white/10"
            style={{ borderColor: cfg.border, color: cfg.textMuted }}
            title="刷新探针与 Worktree 状态"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setIsNewAgent(true);
              setEditingAgent({
                id: '',
                name: '',
                role: 'developer',
                engine: 'codex',
                runtime: 'native',
                wsl_distro: state.wsl_distros?.[0] || '',
                sandbox: 'workspace-write',
                tools: 'read,write,edit,bash',
                thinking: 'medium',
                isolation: 'worktree',
                auto_claim: true,
                is_merger: false,
              });
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 border font-bold cursor-pointer"
            style={{
              backgroundColor: cfg.accent,
              color: cfg.accentContrast,
              borderColor: cfg.accent,
            }}
          >
            <Plus className="w-3.5 h-3.5" /> 新增 CODEX / PI AGENT
          </button>
        </div>
      </div>

      {/* Main Split Deck */}
      <div className="flex-1 flex flex-col xl:flex-row min-h-0 overflow-hidden">
        {/* LEFT PANE: Agents + Worktree & Merge Coordinator */}
        <div className="xl:w-[54%] flex-1 overflow-y-auto p-4 space-y-5 border-b xl:border-b-0 xl:border-r" style={{ borderColor: cfg.border }}>
          {/* Section 1: Agent Pool */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold flex items-center gap-1.5" style={{ color: cfg.textPrimary }}>
                <Cpu className="w-3.5 h-3.5" style={{ color: cfg.accentText }} />
                AGENT 实例池 ({state.agents.length})
              </span>
              <span className="text-[11px]" style={{ color: cfg.textMuted }}>
                仅支持 codex / pi · 分配任务后自动认领执行（无后台乱抢单）
              </span>
            </div>

            <div className="space-y-3">
              {state.agents.map((agent) => {
                const activeRun = state.active_runs[agent.id];
                const isRunning = Boolean(activeRun);
                const engineSupported = agent.engine === 'codex' || agent.engine === 'pi';

                return (
                  <div
                    key={agent.id}
                    className="border p-3.5 space-y-3"
                    style={{
                      backgroundColor: cfg.cardBg,
                      borderColor: isRunning ? cfg.accent : cfg.border,
                      borderLeftWidth: 3,
                      borderLeftColor: isRunning
                        ? cfg.accent
                        : agent.paused
                        ? cfg.textMuted
                        : agent.is_merger
                        ? cfg.success
                        : cfg.info,
                    }}
                  >
                    {/* Agent Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`w-2 h-2 rounded-full ${isRunning ? 'animate-pulse' : ''}`}
                          style={{
                            backgroundColor: isRunning
                              ? cfg.accent
                              : agent.paused
                              ? cfg.textMuted
                              : cfg.success,
                          }}
                        />
                        <span className="text-xs font-bold" style={{ color: cfg.textPrimary }}>
                          @{agent.id}
                        </span>
                        <span className="text-xs font-sans-geek" style={{ color: cfg.textSecondary }}>
                          {agent.name}
                        </span>
                        <span
                          className="text-[10px] font-bold px-1.5 py-0.2 border uppercase"
                          style={{
                            borderColor: engineSupported ? cfg.borderStrong : cfg.danger,
                            color: engineSupported ? cfg.accentText : cfg.dangerText,
                            backgroundColor: engineSupported ? cfg.accentSoft : `${cfg.danger}18`,
                          }}
                        >
                          {agent.engine || 'UNSET'}
                        </span>
                        <span
                          className="text-[10px] font-semibold px-1.5 py-0.2 border uppercase"
                          style={{
                            borderColor: `${cfg.info}55`,
                            color: cfg.info,
                            backgroundColor: `${cfg.info}14`,
                          }}
                        >
                          {formatRuntimeBadge(agent.runtime, agent.wsl_distro)}
                        </span>
                        {agent.is_merger && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.2 border"
                            style={{
                              borderColor: `${cfg.success}66`,
                              color: cfg.successText,
                              backgroundColor: `${cfg.success}16`,
                            }}
                          >
                            <GitMerge className="w-2.5 h-2.5" /> MERGER
                          </span>
                        )}
                        <span
                          className="text-[10px] px-1.5 py-0.2 border"
                          style={{ borderColor: cfg.border, color: cfg.textMuted }}
                        >
                          {agent.isolation === 'worktree' ? 'WORKTREE 隔离' : 'SHARED 共享目录'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 text-[11px]">
                        <button
                          onClick={() => handleTogglePause(agent)}
                          className="inline-flex items-center gap-1 px-2 py-1 border cursor-pointer hover:bg-white/10"
                          style={{
                            borderColor: cfg.border,
                            color: agent.paused ? cfg.accentText : cfg.textSecondary,
                          }}
                          title="暂停/恢复自动认领"
                        >
                          {agent.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                          {agent.paused ? '已暂停' : '接单中'}
                        </button>
                        <button
                          onClick={() => {
                            setIsNewAgent(false);
                            setEditingAgent({ ...agent });
                          }}
                          className="p-1.5 border cursor-pointer hover:bg-white/10"
                          style={{ borderColor: cfg.border, color: cfg.textSecondary }}
                          title="编辑配置"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => handleDeleteAgent(agent)}
                          className="p-1.5 border cursor-pointer hover:bg-white/10"
                          style={{ borderColor: cfg.border, color: cfg.dangerText }}
                          title="删除 Agent"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Config summary line */}
                    <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: cfg.textMuted }}>
                      <span>ROLE: {agent.role || '-'}</span>
                      {agent.model && <span>MODEL: {agent.model}</span>}
                      {agent.engine === 'codex' && (
                        <span>SANDBOX: {agent.sandbox || 'workspace-write'}</span>
                      )}
                      {agent.engine === 'pi' && (
                        <span>TOOLS: {agent.tools || 'default'} · THINK: {agent.thinking || 'default'}</span>
                      )}
                      <span style={{ color: agent.auto_claim ? cfg.successText : cfg.textMuted }}>
                        AUTO_CLAIM: {agent.auto_claim ? 'ON' : 'OFF'}
                      </span>
                    </div>

                    {/* Running banner OR Manual Launch Row */}
                    {isRunning ? (
                      <div
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5 border text-xs"
                        style={{
                          backgroundColor: cfg.accentSoft,
                          borderColor: `${cfg.accent}66`,
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <Zap className="w-3.5 h-3.5 animate-pulse" style={{ color: cfg.accentText }} />
                          <span className="font-bold" style={{ color: cfg.textPrimary }}>
                            RUNNING {activeRun.id}
                          </span>
                          {activeRun.task_id && (
                            <span style={{ color: cfg.accentText }}>[{activeRun.task_id}]</span>
                          )}
                          <span style={{ color: cfg.textMuted }}>
                            started {formatDateTime(activeRun.started_at)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => setSelectedRunId(activeRun.id)}
                            className="px-2 py-1 border text-[11px] cursor-pointer"
                            style={{ borderColor: cfg.borderStrong, color: cfg.textPrimary }}
                          >
                            查看日志
                          </button>
                          <button
                            disabled={busyKey === `stop:${agent.id}`}
                            onClick={() => handleStopAgent(agent.id, true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border text-[11px] font-bold cursor-pointer"
                            style={{
                              borderColor: cfg.danger,
                              backgroundColor: cfg.danger,
                              color: '#ffffff',
                            }}
                          >
                            <Square className="w-3 h-3" /> 强停并释放
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <select
                          value={taskChoice[agent.id] || ''}
                          onChange={(e) =>
                            setTaskChoice((prev) => ({ ...prev, [agent.id]: e.target.value }))
                          }
                          className="px-2 py-1.5 border outline-none max-w-[200px]"
                          style={{
                            backgroundColor: cfg.rootBg,
                            borderColor: cfg.border,
                            color: cfg.textPrimary,
                          }}
                        >
                          <option value="" className={optCls}>选择任务派发...</option>
                          {openTasks.map((t) => (
                            <option key={t.id} value={t.id} className={optCls}>
                              {t.id} · {t.title}
                            </option>
                          ))}
                        </select>

                        <input
                          value={customPrompt[agent.id] || ''}
                          onChange={(e) =>
                            setCustomPrompt((prev) => ({ ...prev, [agent.id]: e.target.value }))
                          }
                          placeholder="或补充指令（支持直接执行）..."
                          className="flex-1 min-w-[140px] px-2.5 py-1.5 border outline-none font-sans-geek"
                          style={{
                            backgroundColor: cfg.rootBg,
                            borderColor: cfg.border,
                            color: cfg.textPrimary,
                          }}
                        />

                        <button
                          disabled={!engineSupported}
                          onClick={() => handlePreview(agent)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 border cursor-pointer disabled:opacity-35"
                          style={{ borderColor: cfg.borderStrong, color: cfg.textSecondary }}
                          title="预览实际执行的 CLI 命令与注入 Prompt"
                        >
                          <Eye className="w-3.5 h-3.5" /> 预览
                        </button>

                        <button
                          disabled={!engineSupported || busyKey === `run:${agent.id}`}
                          onClick={() => handleRunAgent(agent)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 border font-bold cursor-pointer disabled:opacity-35"
                          style={{
                            borderColor: cfg.accent,
                            backgroundColor: cfg.accent,
                            color: cfg.accentContrast,
                          }}
                        >
                          <Play className="w-3.5 h-3.5" /> 执行
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Section 2: Lightweight Worktrees & Merge Agent Coordinator */}
          <section className="space-y-2.5 pt-2 border-t" style={{ borderColor: cfg.border }}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold flex items-center gap-1.5" style={{ color: cfg.textPrimary }}>
                <GitMerge className="w-3.5 h-3.5" style={{ color: cfg.successText }} />
                轻量 WORKTREE 隔离区 &amp; MERGE AGENT 合并协调
              </span>

              <div className="flex items-center gap-2 flex-wrap text-[11px]">
                <span style={{ color: cfg.textMuted }}>Merge Agent:</span>
                <select
                  value={mergerChoice}
                  onChange={(e) => setMergerChoice(e.target.value)}
                  className="px-2 py-1 border outline-none"
                  style={{
                    backgroundColor: cfg.rootBg,
                    borderColor: cfg.border,
                    color: cfg.textPrimary,
                  }}
                >
                  {mergeEligibleAgents.map((a) => (
                    <option key={a.id} value={a.id} className={optCls}>
                      @{a.id} ({a.engine}){a.is_merger ? ' ★' : ''}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1 cursor-pointer select-none" style={{ color: cfg.textSecondary }}>
                  <input
                    type="checkbox"
                    checked={autoCleanAfterMerge}
                    onChange={(e) => setAutoCleanAfterMerge(e.target.checked)}
                  />
                  合并后自动清理
                </label>
              </div>
            </div>

            {!state.is_git_repo ? (
              <div
                className="p-3 border text-xs font-sans-geek"
                style={{ borderColor: cfg.border, backgroundColor: cfg.panelBg, color: cfg.textMuted }}
              >
                当前项目 scope 目录尚未初始化 Git 提交记录，完成首次 `git commit` 后即可启用零冗余 `.pboard-worktrees/` 隔离与 Merge Agent 自动合并。
              </div>
            ) : state.worktrees.length === 0 ? (
              <div
                className="p-3 border text-xs font-sans-geek"
                style={{ borderColor: cfg.border, backgroundColor: cfg.panelBg, color: cfg.textMuted }}
              >
                暂无配置为 Worktree 隔离的 Agent。可在上方 Agent 配置中将隔离模式设为 `worktree`，系统会自动在 `.pboard-worktrees/` 下按需创建并在合并后一键清理（共享 `.git` 对象库，几乎不占额外磁盘）。
              </div>
            ) : (
              <div className="space-y-2.5">
                {state.worktrees.map((wt) => {
                  const statusColor =
                    wt.merge_status === 'clean'
                      ? cfg.successText
                      : wt.merge_status === 'conflict'
                      ? cfg.dangerText
                      : wt.merge_status === 'dirty'
                      ? cfg.accentText
                      : cfg.textMuted;

                  const statusLabel: Record<string, string> = {
                    clean: 'CLEAN 可无冲突合并',
                    conflict: 'CONFLICT 有冲突 · 建议 Merge Agent',
                    dirty: `DIRTY ${wt.dirty_files} 未提交改动`,
                    up_to_date: 'UP_TO_DATE 无新增提交',
                    missing: '未初始化（运行时自动创建）',
                    no_git: '非 Git 仓库',
                  };

                  return (
                    <div
                      key={wt.agent_id}
                      className="border p-3 space-y-2 text-xs"
                      style={{ backgroundColor: cfg.cardBg, borderColor: cfg.border }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <GitBranch className="w-3.5 h-3.5" style={{ color: cfg.info }} />
                          <span className="font-bold" style={{ color: cfg.textPrimary }}>
                            {wt.branch}
                          </span>
                          <span style={{ color: cfg.textMuted }}>→ {wt.base_branch}</span>
                          <span
                            className="text-[10px] px-1.5 py-0.2 border font-semibold"
                            style={{ borderColor: `${statusColor}66`, color: statusColor }}
                          >
                            {statusLabel[wt.merge_status] || wt.merge_status}
                          </span>
                        </div>

                        {wt.exists && (
                          <div className="text-[11px]" style={{ color: cfg.textSecondary }}>
                            +{wt.ahead_commits} commits / -{wt.behind_commits}
                          </div>
                        )}
                      </div>

                      {wt.changed_files && wt.changed_files.length > 0 && (
                        <div className="text-[10.5px] truncate" style={{ color: cfg.textMuted }}>
                          变更文件：{wt.changed_files.slice(0, 5).join(', ')}
                          {wt.changed_files.length > 5 ? ` (+${wt.changed_files.length - 5})` : ''}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="text-[10px] truncate max-w-[260px]" style={{ color: cfg.textMuted }}>
                          {wt.path}
                        </span>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {!wt.exists ? (
                            <button
                              disabled={busyKey === `ensure:${wt.agent_id}`}
                              onClick={() => handleEnsureWorktree(wt.agent_id)}
                              className="px-2.5 py-1 border cursor-pointer hover:bg-white/10"
                              style={{ borderColor: cfg.borderStrong, color: cfg.textPrimary }}
                            >
                              + 初始化隔离区
                            </button>
                          ) : (
                            <>
                              {wt.ahead_commits > 0 && (
                                <>
                                  <button
                                    disabled={busyKey === `merge:${wt.agent_id}` || !mergerChoice}
                                    onClick={() => handleMergeWorktree(wt.agent_id, 'agent')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 border font-bold cursor-pointer disabled:opacity-40"
                                    style={{
                                      borderColor: cfg.success,
                                      backgroundColor: cfg.success,
                                      color: '#ffffff',
                                    }}
                                  >
                                    <GitMerge className="w-3 h-3" /> Merge Agent 合并
                                  </button>
                                  {wt.merge_status === 'clean' && (
                                    <button
                                      disabled={busyKey === `merge:${wt.agent_id}`}
                                      onClick={() => handleMergeWorktree(wt.agent_id, 'direct')}
                                      className="px-2.5 py-1 border cursor-pointer hover:bg-white/10"
                                      style={{ borderColor: cfg.borderStrong, color: cfg.textPrimary }}
                                    >
                                      快速 Git 合并
                                    </button>
                                  )}
                                </>
                              )}
                              <button
                                disabled={busyKey === `clean:${wt.agent_id}`}
                                onClick={() => handleCleanWorktree(wt.agent_id)}
                                className="px-2 py-1 border cursor-pointer hover:bg-white/10"
                                style={{ borderColor: `${cfg.danger}66`, color: cfg.dangerText }}
                              >
                                清理 Worktree
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* RIGHT PANE: Live SSE Streaming Console & Run History */}
        <div className="xl:w-[46%] flex-1 flex flex-col min-h-0 overflow-hidden" style={{ backgroundColor: cfg.rootBg }}>
          {/* Run History Selector */}
          <div
            className="shrink-0 px-4 py-2 border-b flex items-center justify-between gap-2 text-xs"
            style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
          >
            <div className="flex items-center gap-2 overflow-x-auto">
              <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: cfg.accentText }} />
              {state.runs.length === 0 ? (
                <span style={{ color: cfg.textMuted }}>尚无运行记录（在左侧派发任务或合并即可查看实时流）</span>
              ) : (
                state.runs.slice(0, 8).map((r) => {
                  const active = selectedRunId === r.id;
                  const dotCol =
                    r.status === 'running'
                      ? cfg.accent
                      : r.status === 'succeeded'
                      ? cfg.success
                      : cfg.danger;
                  return (
                    <button
                      key={r.id}
                      onClick={() => setSelectedRunId(r.id)}
                      className="inline-flex items-center gap-1.5 px-2 py-1 border text-[11px] shrink-0 cursor-pointer"
                      style={{
                        borderColor: active ? cfg.accent : cfg.border,
                        backgroundColor: active ? cfg.accentSoft : cfg.cardBg,
                        color: active ? cfg.textPrimary : cfg.textSecondary,
                      }}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${r.status === 'running' ? 'animate-pulse' : ''}`}
                        style={{ backgroundColor: dotCol }}
                      />
                      <span className="font-bold">{r.id}</span>
                      <span>{r.agent_id}</span>
                      {r.task_id && <span className="opacity-65">[{r.task_id}]</span>}
                      {r.mode === 'merge' && <span style={{ color: cfg.successText }}>[MERGE]</span>}
                    </button>
                  );
                })
              )}
            </div>

            <div className="inline-flex border shrink-0 text-[10.5px]" style={{ borderColor: cfg.border }}>
              <button
                onClick={() => setLogMode('structured')}
                className="px-2 py-1 cursor-pointer"
                style={{
                  backgroundColor: logMode === 'structured' ? cfg.textPrimary : 'transparent',
                  color: logMode === 'structured' ? cfg.rootBg : cfg.textMuted,
                  fontWeight: logMode === 'structured' ? 700 : 400,
                }}
              >
                STRUCTURED
              </button>
              <button
                onClick={() => setLogMode('raw')}
                className="px-2 py-1 border-l cursor-pointer"
                style={{
                  borderColor: cfg.border,
                  backgroundColor: logMode === 'raw' ? cfg.textPrimary : 'transparent',
                  color: logMode === 'raw' ? cfg.rootBg : cfg.textMuted,
                  fontWeight: logMode === 'raw' ? 700 : 400,
                }}
              >
                RAW
              </button>
            </div>
          </div>

          {/* Selected Run Metadata Header */}
          {selectedRun && (
            <div
              className="shrink-0 px-4 py-2 border-b text-[11px] space-y-1"
              style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.border }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold" style={{ color: cfg.accentText }}>{selectedRun.id}</span>
                  <span>@{selectedRun.agent_id}</span>
                  <span className="uppercase px-1 border" style={{ borderColor: cfg.border }}>
                    {selectedRun.engine} · {selectedRun.mode}
                  </span>
                  <span
                    className="font-bold uppercase"
                    style={{
                      color:
                        selectedRun.status === 'succeeded'
                          ? cfg.successText
                          : selectedRun.status === 'running'
                          ? cfg.accentText
                          : cfg.dangerText,
                    }}
                  >
                    {selectedRun.status}
                  </span>
                </div>
                <span style={{ color: cfg.textMuted }}>
                  {selectedRun.duration_ms ? `${(selectedRun.duration_ms / 1000).toFixed(1)}s` : 'running...'} · exit={selectedRun.exit_code}
                </span>
              </div>
              <div className="truncate" style={{ color: cfg.textMuted }} title={selectedRun.command}>
                $ {selectedRun.command}
              </div>
              {selectedRun.error && (
                <div className="flex items-center gap-1" style={{ color: cfg.dangerText }}>
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{selectedRun.error}</span>
                </div>
              )}
            </div>
          )}

          {/* Live Console Stream */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-1.5 text-[11.5px]">
            {!selectedRun ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 text-xs" style={{ color: cfg.textMuted }}>
                <CheckCircle2 className="w-6 h-6 opacity-40" />
                <div>就绪 · 选择左侧 Agent 派发任务或发起 Merge Agent 合并</div>
              </div>
            ) : (selectedRun.events || []).length === 0 ? (
              <div style={{ color: cfg.textMuted }}>等待进程输出流...</div>
            ) : (
              (selectedRun.events || []).map((ev) => {
                const badgeColor =
                  ev.kind === 'error'
                    ? cfg.dangerText
                    : ev.kind === 'tool'
                    ? cfg.info
                    : ev.kind === 'message'
                    ? cfg.successText
                    : cfg.textMuted;

                return (
                  <div
                    key={ev.seq}
                    className="flex items-start gap-2 leading-relaxed border-b pb-1"
                    style={{ borderColor: `${cfg.border}88` }}
                  >
                    <span className="text-[10px] shrink-0 opacity-50 w-7 text-right">
                      {ev.seq}
                    </span>
                    <span
                      className="text-[9.5px] px-1 border uppercase shrink-0 mt-0.5"
                      style={{ borderColor: `${badgeColor}55`, color: badgeColor }}
                    >
                      {ev.kind}
                    </span>
                    <pre
                      className="flex-1 whitespace-pre-wrap break-all font-mono-geek"
                      style={{ color: ev.kind === 'error' ? cfg.dangerText : cfg.textPrimary }}
                    >
                      {logMode === 'raw' ? ev.raw || ev.summary : ev.summary}
                    </pre>
                  </div>
                );
              })
            )}
            <div ref={logEndRef} />
          </div>
        </div>
      </div>

      {/* Add / Edit Agent Modal */}
      {editingAgent && (
        <AgentEditorModal
          agent={editingAgent}
          isNew={isNewAgent}
          hostTag={hostTag}
          wslDistros={state.wsl_distros || []}
          palette={palette}
          onClose={() => setEditingAgent(null)}
          onSave={async (updated) => {
            await api.registerAgent(updated);
            setEditingAgent(null);
            await fetchControlState();
            await onBoardRefresh();
            onToast('info', `已保存 Agent @${updated.id} 至 index.md`);
          }}
        />
      )}

      {/* Command & Prompt Preview Modal */}
      {previewData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
          <div
            className="w-full max-w-3xl border shadow-2xl overflow-hidden"
            style={{ backgroundColor: cfg.panelBg, borderColor: cfg.borderStrong, color: cfg.textPrimary }}
          >
            <div
              className="flex items-center justify-between px-4 py-2.5 border-b text-xs"
              style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.border }}
            >
              <span className="font-bold" style={{ color: cfg.accentText }}>
                RUN_PREVIEW // @{previewData.agent_id} ({previewData.engine} · {previewData.runtime === 'wsl' ? `WSL${previewData.wsl_distro ? ':' + previewData.wsl_distro : ''}` : hostTag})
              </span>
              <button
                onClick={() => setPreviewData(null)}
                className="p-1 border cursor-pointer"
                style={{ borderColor: cfg.border }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div>
                <div className="mb-1" style={{ color: cfg.textMuted }}>WORKING_DIR</div>
                <div className="p-2 border" style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border }}>
                  {previewData.work_dir}
                </div>
              </div>
              <div>
                <div className="mb-1" style={{ color: cfg.textMuted }}>CLI_COMMAND</div>
                <pre className="p-2.5 border whitespace-pre-wrap break-all" style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.info }}>
                  $ {previewData.command}
                </pre>
              </div>
              <div>
                <div className="mb-1" style={{ color: cfg.textMuted }}>INJECTED_PROMPT</div>
                <pre className="max-h-[45vh] overflow-auto p-3 border whitespace-pre-wrap leading-relaxed" style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border }}>
                  {previewData.prompt}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// --- Agent Configuration Editor Modal (Strictly Codex & Pi, Native vs WSL First-Class Equal) ---
const AgentEditorModal: React.FC<{
  agent: AgentConfig;
  isNew: boolean;
  hostTag: string;
  wslDistros: string[];
  palette: G4Palette;
  onClose: () => void;
  onSave: (cfg: AgentConfig) => Promise<void>;
}> = ({ agent, isNew, hostTag, wslDistros, palette, onClose, onSave }) => {
  const [form, setForm] = useState<AgentConfig>({
    ...agent,
    engine: agent.engine === 'pi' ? 'pi' : 'codex',
    runtime: agent.runtime === 'wsl' ? 'wsl' : 'native',
    isolation: agent.isolation === 'shared' ? 'shared' : 'worktree',
  });
  const [saving, setSaving] = useState(false);
  const [scanResult, setScanResult] = useState<ModelScanResult | null>(null);
  const [scanningModels, setScanningModels] = useState(false);
  const [modelQuery, setModelQuery] = useState('');

  const runModelScan = useCallback(async () => {
    setScanningModels(true);
    try {
      const res = await api.scanModels({
        engine: form.engine || 'codex',
        runtime: form.runtime || 'native',
        wsl_distro: form.runtime === 'wsl' ? form.wsl_distro || '' : '',
        binary_path: form.binary_path || '',
      });
      setScanResult(res);
    } catch (e) {
      setScanResult({
        engine: form.engine || 'codex',
        runtime: form.runtime || 'native',
        source: '',
        models: [],
        error: e instanceof Error ? e.message : '扫描失败',
      });
    } finally {
      setScanningModels(false);
    }
  }, [form.engine, form.runtime, form.wsl_distro, form.binary_path]);

  useEffect(() => {
    void runModelScan();
  }, [runModelScan]);

  const filteredModels = (scanResult?.models || []).filter((m) => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return true;
    return `${m.id} ${m.provider || ''} ${m.name} ${m.description || ''}`.toLowerCase().includes(q);
  });

  const cfg = G4_PALETTES[palette];
  const optCls = optionClass(palette);
  const inputStyle = {
    backgroundColor: cfg.rootBg,
    borderColor: cfg.border,
    color: cfg.textPrimary,
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.id.trim()) return;
    setSaving(true);
    try {
      await onSave({
        ...form,
        id: form.id.trim(),
        name: form.name.trim() || form.id.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
      <div
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto border shadow-2xl font-mono-geek"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.borderStrong, color: cfg.textPrimary }}
      >
        <div
          className="flex items-center justify-between px-4 py-2.5 border-b text-xs"
          style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.border }}
        >
          <span className="font-bold" style={{ color: cfg.accentText }}>
            {isNew ? 'NEW_AGENT // CODEX OR PI' : `EDIT_AGENT // @${agent.id}`}
          </span>
          <button onClick={onClose} className="p-1 border cursor-pointer" style={{ borderColor: cfg.border }}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <form onSubmit={submit} className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span style={{ color: cfg.textMuted }}>AGENT_ID *</span>
              <input
                required
                disabled={!isNew}
                value={form.id}
                onChange={(e) => setForm({ ...form, id: e.target.value })}
                placeholder="codex-worker-1"
                className="w-full px-2.5 py-1.5 border outline-none disabled:opacity-55"
                style={inputStyle}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: cfg.textMuted }}>显示名称</span>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Codex 后端工程师"
                className="w-full px-2.5 py-1.5 border outline-none font-sans-geek"
                style={inputStyle}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <label className="space-y-1">
              <span style={{ color: cfg.textMuted }}>引擎 ENGINE</span>
              <select
                value={form.engine}
                onChange={(e) => setForm({ ...form, engine: e.target.value as 'codex' | 'pi' })}
                className="w-full px-2 py-1.5 border outline-none"
                style={inputStyle}
              >
                <option value="codex" className={optCls}>codex</option>
                <option value="pi" className={optCls}>pi</option>
              </select>
            </label>

            <label className="space-y-1">
              <span style={{ color: cfg.textMuted }}>运行位置 RUNTIME</span>
              <select
                value={form.runtime || 'native'}
                onChange={(e) => setForm({ ...form, runtime: e.target.value as 'native' | 'wsl' })}
                className="w-full px-2 py-1.5 border outline-none"
                style={inputStyle}
              >
                <option value="native" className={optCls}>本机原生 ({hostTag})</option>
                <option value="wsl" className={optCls}>WSL 子系统</option>
              </select>
            </label>

            <label className="space-y-1">
              <span style={{ color: cfg.textMuted }}>工作区隔离</span>
              <select
                value={form.isolation || 'worktree'}
                onChange={(e) => setForm({ ...form, isolation: e.target.value })}
                className="w-full px-2 py-1.5 border outline-none"
                style={inputStyle}
              >
                <option value="worktree" className={optCls}>独立 Worktree</option>
                <option value="shared" className={optCls}>共享项目目录</option>
              </select>
            </label>

            <label className="space-y-1">
              <span style={{ color: cfg.textMuted }}>角色 ROLE</span>
              <input
                value={form.role || ''}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                placeholder="backend / merger"
                className="w-full px-2 py-1.5 border outline-none"
                style={inputStyle}
              />
            </label>
          </div>

          {form.runtime === 'wsl' && (
            <div className="grid grid-cols-2 gap-2.5 p-2.5 border" style={{ borderColor: `${cfg.info}44`, backgroundColor: `${cfg.info}0d` }}>
              <label className="space-y-1">
                <span style={{ color: cfg.info }}>WSL 发行版 DISTRO (留空走默认)</span>
                {wslDistros.length > 0 ? (
                  <select
                    value={form.wsl_distro || ''}
                    onChange={(e) => setForm({ ...form, wsl_distro: e.target.value })}
                    className="w-full px-2 py-1.5 border outline-none"
                    style={inputStyle}
                  >
                    <option value="" className={optCls}>默认 WSL 发行版</option>
                    {wslDistros.map((d) => (
                      <option key={d} value={d} className={optCls}>{d}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={form.wsl_distro || ''}
                    onChange={(e) => setForm({ ...form, wsl_distro: e.target.value })}
                    placeholder="如 Ubuntu（留空用默认 WSL）"
                    className="w-full px-2.5 py-1.5 border outline-none"
                    style={inputStyle}
                  />
                )}
              </label>
              <div className="text-[11px] font-sans-geek flex items-center" style={{ color: cfg.textSecondary }}>
                Windows 路径（如 <code className="font-mono-geek mx-0.5">D:\Proj</code> 或 <code className="font-mono-geek mx-0.5">\\wsl.localhost\...</code>）执行时会自动映射为 WSL 内 Linux 路径。
              </div>
            </div>
          )}

          {/* Engine-specific parameters */}
          {form.engine === 'codex' ? (
            <div className="grid grid-cols-1 gap-2.5">
              <label className="space-y-1">
                <span style={{ color: cfg.textMuted }}>CODEX SANDBOX</span>
                <select
                  value={form.sandbox || 'workspace-write'}
                  onChange={(e) => setForm({ ...form, sandbox: e.target.value })}
                  className="w-full px-2 py-1.5 border outline-none"
                  style={inputStyle}
                >
                  <option value="workspace-write" className={optCls}>workspace-write (推荐)</option>
                  <option value="read-only" className={optCls}>read-only (只读评审)</option>
                  <option value="danger-full-access" className={optCls}>danger-full-access</option>
                </select>
              </label>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span style={{ color: cfg.textMuted }}>PI TOOLS 白名单</span>
                <input
                  value={form.tools || ''}
                  onChange={(e) => setForm({ ...form, tools: e.target.value })}
                  placeholder="read,write,edit,bash"
                  className="w-full px-2 py-1.5 border outline-none"
                  style={inputStyle}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: cfg.textMuted }}>THINKING</span>
                <select
                  value={form.thinking || ''}
                  onChange={(e) => setForm({ ...form, thinking: e.target.value })}
                  className="w-full px-2 py-1.5 border outline-none"
                  style={inputStyle}
                >
                  <option value="" className={optCls}>default</option>
                  <option value="low" className={optCls}>low</option>
                  <option value="medium" className={optCls}>medium</option>
                  <option value="high" className={optCls}>high</option>
                </select>
              </label>
            </div>
          )}

          {/* Auto-Scanned Supported Model Picker */}
          <div className="border p-2.5 space-y-2" style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-bold" style={{ color: cfg.textPrimary }}>
                  模型选择 MODEL
                </span>
                <span className="text-[10.5px]" style={{ color: cfg.textMuted }}>
                  {scanningModels
                    ? '正在扫描本机/WSL 可用模型...'
                    : scanResult
                    ? `已扫描 ${scanResult.models.length} 个 (${scanResult.source})`
                    : ''}
                </span>
              </div>
              <button
                type="button"
                disabled={scanningModels}
                onClick={() => void runModelScan()}
                className="inline-flex items-center gap-1 px-2 py-0.5 border text-[10.5px] cursor-pointer hover:bg-white/10"
                style={{ borderColor: cfg.borderStrong, color: cfg.textSecondary }}
              >
                <RefreshCw className={`w-3 h-3 ${scanningModels ? 'animate-spin' : ''}`} />
                重新扫描
              </button>
            </div>

            {scanResult?.error && (
              <div className="text-[11px]" style={{ color: cfg.dangerText }}>
                {scanResult.error}
              </div>
            )}

            <div className="flex gap-2">
              <input
                value={modelQuery}
                onChange={(e) => setModelQuery(e.target.value)}
                placeholder="筛选已扫描模型（如 gpt / deepseek / kimi / qwen）..."
                className="flex-1 px-2.5 py-1.5 border outline-none text-xs"
                style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border, color: cfg.textPrimary }}
              />
              {form.model && (
                <button
                  type="button"
                  onClick={() => setForm({ ...form, model: '' })}
                  className="px-2 py-1 border text-[10.5px] cursor-pointer shrink-0"
                  style={{ borderColor: cfg.border, color: cfg.textMuted }}
                  title="清除自定义模型，恢复跟随引擎默认"
                >
                  已选: {form.model.length > 20 ? form.model.slice(0, 20) + '…' : form.model} ×
                </button>
              )}
            </div>

            <div
              className="max-h-44 overflow-y-auto border divide-y"
              style={{ borderColor: cfg.border, backgroundColor: cfg.panelBg }}
            >
              <button
                type="button"
                onClick={() => setForm({ ...form, model: '' })}
                className="w-full text-left px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] cursor-pointer transition"
                style={{
                  borderColor: cfg.border,
                  backgroundColor: !form.model ? cfg.accentSoft : 'transparent',
                  color: !form.model ? cfg.accentText : cfg.textSecondary,
                }}
              >
                <span className="font-semibold">跟随引擎默认模型（不传 --model）</span>
                {!form.model && <span className="text-[10px] font-bold">✓ 默认</span>}
              </button>

              {filteredModels.map((m) => {
                const selected = form.model === m.id;
                return (
                  <button
                    type="button"
                    key={m.id}
                    onClick={() => setForm({ ...form, model: m.id })}
                    className="w-full text-left px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] cursor-pointer transition hover:opacity-90"
                    style={{
                      borderColor: cfg.border,
                      backgroundColor: selected ? cfg.accentSoft : 'transparent',
                      color: selected ? cfg.accentText : cfg.textPrimary,
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {m.provider && (
                        <span
                          className="text-[9.5px] px-1 border shrink-0"
                          style={{ borderColor: cfg.border, color: cfg.textMuted }}
                        >
                          {m.provider}
                        </span>
                      )}
                      <span className="font-semibold truncate">{m.name || m.id}</span>
                      {m.is_default && (
                        <span
                          className="text-[9px] px-1 border shrink-0"
                          style={{ borderColor: `${cfg.success}66`, color: cfg.successText }}
                        >
                          CONFIG_DEFAULT
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 text-[10px]" style={{ color: cfg.textMuted }}>
                      {m.context && <span>{m.context}</span>}
                      {m.thinking && <span style={{ color: cfg.info }}>THINK</span>}
                      {selected && <span className="font-bold" style={{ color: cfg.accentText }}>✓</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>
              {form.runtime === 'wsl'
                ? 'WSL 内 Linux 可执行路径 BINARY_PATH (可选，留空自动探测)'
                : '本机可执行路径 BINARY_PATH (可选，留空自动探测)'}
            </span>
            <input
              value={form.binary_path || ''}
              onChange={(e) => setForm({ ...form, binary_path: e.target.value })}
              placeholder={
                form.runtime === 'wsl'
                  ? '如 /home/user/.local/bin/pi 或留空自动探测'
                  : '如 C:\\Users\\...\\pi.cmd 或留空自动探测'
              }
              className="w-full px-2.5 py-1.5 border outline-none"
              style={inputStyle}
            />
          </label>

          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>附加角色提示词 SYSTEM_PROMPT_APPEND (可选)</span>
            <textarea
              rows={3}
              value={form.system_prompt_append || ''}
              onChange={(e) => setForm({ ...form, system_prompt_append: e.target.value })}
              placeholder="例如：修改代码前先跑测试，严禁改动无关模块..."
              className="w-full px-2.5 py-1.5 border outline-none font-sans-geek"
              style={inputStyle}
            />
          </label>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.auto_claim}
                onChange={(e) => setForm({ ...form, auto_claim: e.target.checked })}
              />
              <span className="font-sans-geek">分配任务时自动认领并拉起执行</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.is_merger)}
                onChange={(e) => setForm({ ...form, is_merger: e.target.checked })}
              />
              <span className="font-sans-geek">设为 Merge 合并协调 Agent</span>
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 border cursor-pointer" style={{ borderColor: cfg.border, color: cfg.textMuted }}>
              CANCEL
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 border font-bold cursor-pointer"
              style={{ borderColor: cfg.accent, backgroundColor: cfg.accent, color: cfg.accentContrast }}
            >
              {saving ? 'SAVING...' : 'SAVE_AGENT'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
