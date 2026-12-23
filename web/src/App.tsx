import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  FolderTree,
  Globe,
  Kanban,
  Layers,
  MessageSquare,
  Network,
  RefreshCw,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { api } from './api';
import { AgentControlPanel } from './components/AgentControlPanel';
import { ArchitectureDrawer } from './components/ArchitectureDrawer';
import { CommsPanel } from './components/CommsPanel';
import { GoalDrawer } from './components/GoalDrawer';
import { KanbanView } from './components/KanbanView';
import { MarvelTimelineView } from './components/MarvelTimelineView';
import { CreateGoalModal, CreateTaskModal, PromptInspectModal } from './components/Modals';
import { SwimlaneView } from './components/SwimlaneView';
import { TaskDrawer } from './components/TaskDrawer';
import { TreeGraphView } from './components/TreeGraphView';
import { useBoardData } from './hooks/useBoardData';
import { useI18n, type I18nKey } from './i18n';
import type {
  G4Palette,
  Goal,
  SwimlaneGroupBy,
  Task,
  TaskStatus,
  ViewTab,
} from './types';
import { G4_PALETTES } from './utils/format';

const PALETTE_ORDER: G4Palette[] = ['braun', 'amber', 'titanium', 'light'];

const NAV_TABS: {
  id: ViewTab;
  code: string;
  labelKey: I18nKey;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'kanban', code: '01', labelKey: 'tabKanban', icon: Kanban },
  { id: 'swimlanes', code: '02', labelKey: 'tabSwimlanes', icon: Layers },
  { id: 'timeline', code: '03', labelKey: 'tabTimeline', icon: Sparkles },
  { id: 'tree', code: '04', labelKey: 'tabTree', icon: FolderTree },
  { id: 'comms', code: '05', labelKey: 'tabComms', icon: MessageSquare },
  { id: 'agents', code: '06', labelKey: 'tabAgents', icon: Cpu },
];

function getInitialPalette(): G4Palette {
  const q = new URLSearchParams(window.location.search).get('palette');
  if (q === 'braun' || q === 'amber' || q === 'titanium' || q === 'light') return q;
  return 'braun';
}

export default function App() {
  const { lang, setLang, t, paletteLabel } = useI18n();
  const board = useBoardData();
  const [palette, setPalette] = useState<G4Palette>(getInitialPalette);
  const [activeTab, setActiveTab] = useState<ViewTab>('kanban');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedGoalId, setSelectedGoalId] = useState<string | null>(null);
  const [showCreateTask, setShowCreateTask] = useState(false);
  const [presetGoalId, setPresetGoalId] = useState<string | undefined>(undefined);
  const [presetParentTaskId, setPresetParentTaskId] = useState<string | undefined>(undefined);
  const [showCreateGoal, setShowCreateGoal] = useState(false);
  const [presetParentGoalId, setPresetParentGoalId] = useState<string | undefined>(undefined);
  const [showPromptModal, setShowPromptModal] = useState(false);
  const [showGoalPanel, setShowGoalPanel] = useState(false);
  const [showArchDrawer, setShowArchDrawer] = useState(false);

  const openCreateTask = (goalId?: string, parentTaskId?: string) => {
    setPresetGoalId(goalId);
    setPresetParentTaskId(parentTaskId);
    setShowCreateTask(true);
  };

  const openCreateGoal = (parentGoalId?: string) => {
    setPresetParentGoalId(parentGoalId);
    setShowCreateGoal(true);
  };

  const selectTask = (taskId: string) => {
    setSelectedGoalId(null);
    setSelectedTaskId(taskId);
  };

  const selectGoal = (goalId: string) => {
    setSelectedTaskId(null);
    setSelectedGoalId(goalId);
  };

  const cfg = G4_PALETTES[palette];

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete('edition');
    url.searchParams.set('palette', palette);
    window.history.replaceState({}, '', url.toString());
  }, [palette]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        setSelectedTaskId(null);
        setSelectedGoalId(null);
        setShowCreateTask(false);
        setShowCreateGoal(false);
        setShowPromptModal(false);
        setShowArchDrawer(false);
        return;
      }
      if (e.key >= '1' && e.key <= '6') {
        const idx = Number(e.key) - 1;
        if (NAV_TABS[idx]) setActiveTab(NAV_TABS[idx].id);
        return;
      }
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openCreateTask(undefined, undefined);
      } else if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        openCreateGoal(undefined);
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        setShowArchDrawer((v) => !v);
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        setShowPromptModal((v) => !v);
      } else if (e.key === 'r' || e.key === 'R') {
        void api.reload().then(board.refreshAll);
      } else if (e.key === ']') {
        setPalette((cur) => PALETTE_ORDER[(PALETTE_ORDER.indexOf(cur) + 1) % PALETTE_ORDER.length]);
      } else if (e.key === '[') {
        setPalette((cur) => PALETTE_ORDER[(PALETTE_ORDER.indexOf(cur) + PALETTE_ORDER.length - 1) % PALETTE_ORDER.length]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [board.refreshAll]);

  const snap = board.snapshot;
  const selectedTask: Task | null = snap?.tasks.find((t) => t.id === selectedTaskId) || null;
  const selectedGoal: Goal | null = snap?.goals.find((g) => g.id === selectedGoalId) || null;

  const handleQuickAssign = async (taskId: string, agentId: string) => {
    try {
      await api.assignTask(taskId, agentId, 'user');
      await board.refreshAll();
    } catch (e) {
      board.pushToast('error', e instanceof Error ? e.message : lang === 'en' ? 'Assignment failed' : '分配失败');
    }
  };

  const handleDropStatus = async (taskId: string, newStatus: TaskStatus) => {
    const task = snap?.tasks.find((t) => t.id === taskId);
    if (!task || task.effective_status === newStatus) return;
    try {
      if (newStatus === 'assigned' && !task.assignee) {
        const firstAgent = snap?.project.agents[0]?.id;
        if (firstAgent && task.effective_status !== 'completed') {
          await api.assignTask(taskId, firstAgent, 'user');
        } else if (firstAgent) {
          await api.updateTask(taskId, {
            assignee: firstAgent,
            status: 'assigned',
            progress_note: lang === 'en' ? `Reopened and assigned to @${firstAgent}` : `重新打开并分配给 @${firstAgent}`,
            actor: 'user',
          });
        } else {
          return;
        }
      } else if (newStatus === 'unassigned') {
        if (task.effective_status === 'completed') {
          await api.updateTask(taskId, {
            status: 'unassigned',
            progress_note: lang === 'en' ? 'Reopened to Unassigned' : '重新打开并退回未分配',
            actor: 'user',
          });
        } else {
          await api.assignTask(taskId, '', 'user');
        }
      } else {
        await api.updateTask(taskId, {
          status: newStatus,
          progress_note: lang === 'en' ? `Kanban drag status -> ${newStatus}` : `看板拖拽切换状态 -> ${newStatus}`,
          actor: 'user',
        });
      }
      await board.refreshAll();
    } catch (e) {
      board.pushToast('error', e instanceof Error ? e.message : lang === 'en' ? 'Status change failed' : '状态切换失败');
    }
  };

  const handleDropSwimlaneCell = async (
    taskId: string,
    laneId: string,
    newStatus: TaskStatus,
    groupBy: SwimlaneGroupBy
  ) => {
    const task = snap?.tasks.find((t) => t.id === taskId);
    if (!task) return;
    try {
      if (groupBy === 'agent') {
        const targetAgent = laneId === '_unassigned' ? '' : laneId;
        if ((task.assignee || '') !== targetAgent) {
          await api.assignTask(taskId, targetAgent, 'user');
        }
        if (targetAgent && newStatus !== 'assigned' && newStatus !== 'unassigned') {
          await api.updateTask(taskId, { status: newStatus, actor: 'user' });
        }
      } else if (groupBy === 'goal') {
        const patch: { goal_id?: string; status?: TaskStatus; actor: string } = { actor: 'user' };
        if (laneId !== '_orphan' && task.goal_id !== laneId) patch.goal_id = laneId;
        if (task.effective_status !== newStatus) patch.status = newStatus;
        if (patch.status === 'assigned' && !task.assignee) {
          const firstAgent = snap?.project.agents[0]?.id;
          if (firstAgent) await api.assignTask(taskId, firstAgent, 'user');
        } else if (patch.goal_id || patch.status) {
          await api.updateTask(taskId, patch);
        }
      } else if (groupBy === 'priority') {
        const patch: { priority?: string; status?: TaskStatus; actor: string } = { actor: 'user' };
        if (task.priority !== laneId) patch.priority = laneId;
        if (task.effective_status !== newStatus) patch.status = newStatus;
        await api.updateTask(taskId, patch);
      }
      await board.refreshAll();
    } catch (e) {
      board.pushToast('error', e instanceof Error ? e.message : lang === 'en' ? 'Swimlane drop failed' : '泳道拖拽失败');
    }
  };

  if (board.loading && !snap) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#0a0a0c] text-zinc-300 font-mono-geek text-xs">
        {t('booting')}
      </div>
    );
  }

  if (board.error && !snap) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-3 bg-[#0a0a0c] text-rose-400 font-mono-geek text-xs p-6">
        <AlertTriangle className="w-6 h-6" />
        <div>{t('backendErr')} :: {board.error}</div>
        <button
          onClick={() => void board.refreshAll()}
          className="px-3 py-1 border border-rose-400 cursor-pointer"
        >
          {t('retry')}
        </button>
      </div>
    );
  }

  if (!snap) return null;

  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden font-sans-geek ${
        cfg.isLight ? 'dot-matrix-light' : 'dot-matrix-bg'
      }`}
      style={{ backgroundColor: cfg.rootBg, color: cfg.textPrimary }}
    >
      {/* FINALIZED G4 INDUSTRIAL OPS DECK HEADER */}
      <header
        className="shrink-0 border-b px-5 py-3"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Left: Brand + Project North Star + Oversized Tabular KPIs */}
          <div className="flex items-center gap-6 flex-wrap">
            <div>
              <div
                className="flex items-center gap-2 font-mono-geek text-[10px] tracking-widest uppercase"
                style={{ color: cfg.textMuted }}
              >
                <span className="inline-block w-2 h-2" style={{ backgroundColor: cfg.accent }} />
                AGENT OPS // {snap.project.id}
              </div>
              <button
                onClick={() => setShowGoalPanel((v) => !v)}
                className="font-display-geek text-lg font-bold tracking-tight transition cursor-pointer text-left hover:opacity-85"
                style={{ color: cfg.textPrimary }}
                title={t('goalNorthStarTooltip')}
              >
                {snap.project.title}
              </button>
            </div>

            {/* Oversized Tabular Industrial KPI Readouts */}
            <div
              className="hidden sm:flex items-center gap-5 pl-5 border-l font-mono-geek"
              style={{ borderColor: cfg.border }}
            >
              <div>
                <div className="text-[9.5px] tracking-wider" style={{ color: cfg.textMuted }}>
                  {t('progress')}
                </div>
                <div className="text-xl font-bold leading-none mt-0.5" style={{ color: cfg.textPrimary }}>
                  {Math.round(snap.summary.percent)}
                  <span className="text-xs ml-0.5" style={{ color: cfg.accentText }}>%</span>
                </div>
              </div>

              <div>
                <div className="text-[9.5px] tracking-wider" style={{ color: cfg.textMuted }}>
                  {t('tasks')}
                </div>
                <div className="text-xl font-bold leading-none mt-0.5" style={{ color: cfg.textPrimary }}>
                  <span style={{ color: cfg.successText }}>
                    {String(snap.summary.completed_tasks).padStart(2, '0')}
                  </span>
                  <span style={{ color: cfg.textMuted }}>
                    /{String(snap.summary.total_tasks).padStart(2, '0')}
                  </span>
                </div>
              </div>

              <div>
                <div className="text-[9.5px] tracking-wider" style={{ color: cfg.textMuted }}>
                  {t('goals')}
                </div>
                <div className="text-xl font-bold leading-none mt-0.5" style={{ color: cfg.textPrimary }}>
                  {String(snap.summary.completed_goals).padStart(2, '0')}
                  <span style={{ color: cfg.textMuted }}>
                    /{String(snap.summary.total_goals).padStart(2, '0')}
                  </span>
                </div>
              </div>

              <div>
                <div className="text-[9.5px] tracking-wider" style={{ color: cfg.textMuted }}>
                  {t('stalled')}
                </div>
                <div
                  className="text-xl font-bold leading-none mt-0.5"
                  style={{
                    color: snap.summary.stalled_tasks > 0 ? cfg.dangerText : cfg.textMuted,
                  }}
                >
                  {String(snap.summary.stalled_tasks).padStart(2, '0')}
                </div>
              </div>
            </div>
          </div>

          {/* Right: 4 Color Palettes + Language Toggle + Prompt & Reload */}
          <div className="flex items-center gap-2 flex-wrap font-mono-geek text-xs">
            <div
              className="inline-flex items-center border"
              style={{ borderColor: cfg.borderStrong, backgroundColor: cfg.rootBg }}
              title={t('paletteSwitchTooltip')}
            >
              {PALETTE_ORDER.map((pid) => {
                const p = G4_PALETTES[pid];
                const active = palette === pid;
                return (
                  <button
                    key={pid}
                    onClick={() => setPalette(pid)}
                    title={paletteLabel(pid)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border-r last:border-r-0 text-[11px] transition cursor-pointer"
                    style={{
                      borderColor: cfg.border,
                      backgroundColor: active ? cfg.panelBgAlt : 'transparent',
                      color: active ? cfg.textPrimary : cfg.textMuted,
                      fontWeight: active ? 700 : 400,
                    }}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{
                        backgroundColor: p.swatch,
                        border: pid === 'light' ? '1px solid #a1a1aa' : undefined,
                        boxShadow: active ? `0 0 8px ${p.swatch}` : undefined,
                      }}
                    />
                    {paletteLabel(pid)}
                  </button>
                );
              })}
            </div>

            {/* Bilingual EN / 中文 Toggle */}
            <button
              onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border font-semibold transition cursor-pointer hover:opacity-85 text-[11px]"
              style={{
                borderColor: cfg.borderStrong,
                backgroundColor: cfg.rootBg,
                color: cfg.textPrimary,
              }}
              title={t('langSwitchTooltip')}
            >
              <Globe className="w-3.5 h-3.5" style={{ color: cfg.info }} />
              <span style={{ color: lang === 'en' ? cfg.accentText : cfg.textMuted }}>EN</span>
              <span style={{ color: cfg.textMuted }}>/</span>
              <span style={{ color: lang === 'zh' ? cfg.accentText : cfg.textMuted }}>中</span>
            </button>

            <button
              onClick={() => setShowArchDrawer((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border font-semibold transition cursor-pointer hover:bg-white/10"
              style={{
                borderColor: showArchDrawer ? cfg.accent : cfg.borderStrong,
                backgroundColor: showArchDrawer ? cfg.accentSoft : 'transparent',
                color: showArchDrawer ? cfg.accentText : cfg.textPrimary,
              }}
              title={t('archBtnTooltip')}
            >
              <Network className="w-3.5 h-3.5" style={{ color: cfg.info }} />
              <span>{t('archBtn')}</span>
              {snap.architectures?.[0]?.summary?.total_nodes > 0 && (
                <span
                  className="text-[10px] px-1 border"
                  style={{
                    borderColor: `${cfg.success}66`,
                    color: cfg.successText,
                    backgroundColor: `${cfg.success}14`,
                  }}
                >
                  {snap.architectures[0].summary.completed_nodes}/
                  {snap.architectures[0].summary.total_nodes}
                </span>
              )}
            </button>

            <button
              onClick={() => setShowPromptModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border font-semibold transition cursor-pointer hover:bg-white/10"
              style={{ borderColor: cfg.borderStrong, color: cfg.textPrimary }}
            >
              <Terminal className="w-3.5 h-3.5" style={{ color: cfg.accentText }} /> {t('promptBtn')}
            </button>

            <button
              onClick={() => void api.reload().then(board.refreshAll)}
              className="p-1.5 border transition cursor-pointer hover:bg-white/10"
              style={{ borderColor: cfg.border, color: cfg.textMuted }}
              title={t('reloadTitle')}
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Navigation Strip + Live SSE & Scope Telemetry */}
        <div
          className="mt-3 pt-2.5 border-t flex flex-wrap items-center justify-between gap-2 font-mono-geek text-xs"
          style={{ borderColor: cfg.border }}
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            {NAV_TABS.map((tab) => {
              const active = activeTab === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border transition cursor-pointer font-semibold tracking-wide"
                  style={{
                    backgroundColor: active ? cfg.textPrimary : cfg.cardBg,
                    color: active ? cfg.rootBg : cfg.textSecondary,
                    borderColor: active ? cfg.textPrimary : cfg.border,
                  }}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="opacity-55 text-[10px]">{tab.code}</span>
                  <span>{t(tab.labelKey)}</span>
                  {tab.id === 'comms' && snap.comms.length > 0 && (
                    <span
                      className="text-[10px] px-1"
                      style={{
                        backgroundColor: active ? cfg.rootBg : cfg.panelBgAlt,
                        color: active ? cfg.textPrimary : cfg.accentText,
                      }}
                    >
                      {snap.comms.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2.5 text-[11px]" style={{ color: cfg.textMuted }}>
            <span
              className="inline-flex items-center gap-1.5 font-semibold"
              style={{ color: board.sseConnected ? cfg.success : cfg.danger }}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${board.sseConnected ? 'animate-pulse' : ''}`}
                style={{ backgroundColor: board.sseConnected ? cfg.success : cfg.danger }}
              />
              {board.sseConnected ? t('sseLive') : t('sseOffline')}
            </span>
            <span>·</span>
            <span className="truncate max-w-[260px]" title={snap.project.resolved_scope}>
              {snap.project.resolved_scope}
            </span>
            <span className="hidden xl:inline opacity-65">· {t('shortcutHint')}</span>
          </div>
        </div>
      </header>

      {/* Expandable Overall Project Goal Strip */}
      {showGoalPanel && (
        <div
          className="px-5 py-3 border-b font-mono-geek text-xs flex items-start justify-between gap-4"
          style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.accent }}
        >
          <div className="flex-1 min-w-0">
            <div className="font-bold mb-1" style={{ color: cfg.accentText }}>
              // {t('goalNorthStar')} ({snap.project.index_file_path})
            </div>
            <div
              className="whitespace-pre-wrap font-sans-geek leading-relaxed max-h-36 overflow-y-auto"
              style={{ color: cfg.textPrimary }}
            >
              {snap.project.body}
            </div>
          </div>
          <button
            onClick={() => setShowGoalPanel(false)}
            className="px-2 py-0.5 border cursor-pointer shrink-0"
            style={{ borderColor: cfg.border, color: cfg.textMuted }}
          >
            {t('close')}
          </button>
        </div>
      )}

      {/* Main View */}
      <main className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'kanban' && (
          <KanbanView
            tasks={snap.tasks}
            goals={snap.goals}
            agents={snap.project.agents || []}
            palette={palette}
            onSelectTask={(t) => selectTask(t.id)}
            onQuickAssign={handleQuickAssign}
            onDropStatus={handleDropStatus}
            onOpenCreateTask={(gid) => openCreateTask(gid, undefined)}
          />
        )}
        {activeTab === 'swimlanes' && board.swimlanes && (
          <SwimlaneView
            data={board.swimlanes}
            agents={snap.project.agents || []}
            groupBy={board.groupBy}
            palette={palette}
            onChangeGroupBy={board.setGroupBy}
            onSelectTask={(t) => selectTask(t.id)}
            onSelectGoal={(gid) => selectGoal(gid)}
            onBranchChildGoal={(pgid) => openCreateGoal(pgid)}
            onQuickAssign={handleQuickAssign}
            onDropCell={handleDropSwimlaneCell}
          />
        )}
        {activeTab === 'timeline' && board.timeline && (
          <MarvelTimelineView
            timeline={board.timeline}
            agents={snap.project.agents || []}
            palette={palette}
            onSelectTask={(tid) => selectTask(tid)}
            onSelectGoal={(gid) => selectGoal(gid)}
            onCreateGoal={(pgid) => openCreateGoal(pgid)}
            onCreateTask={(gid) => openCreateTask(gid, undefined)}
          />
        )}
        {activeTab === 'tree' && board.tree && (
          <TreeGraphView
            tree={board.tree}
            agents={snap.project.agents || []}
            palette={palette}
            onSelectTask={(tid) => selectTask(tid)}
            onSelectGoal={(gid) => selectGoal(gid)}
            onCreateChildGoal={(pgid) => openCreateGoal(pgid)}
            onCreateChildTask={(gid, ptid) => openCreateTask(gid, ptid)}
          />
        )}
        {activeTab === 'comms' && (
          <CommsPanel
            comms={snap.comms || []}
            agents={snap.project.agents || []}
            tasks={snap.tasks}
            palette={palette}
            onPostComm={async (payload) => {
              await api.postComm(payload);
              await board.refreshAll();
            }}
            onSelectTask={(tid) => selectTask(tid)}
          />
        )}
        {activeTab === 'agents' && (
          <AgentControlPanel
            tasks={snap.tasks}
            palette={palette}
            onBoardRefresh={board.refreshAll}
            onToast={board.pushToast}
          />
        )}
      </main>

      {/* Floating Right-Side Mermaid Architecture Panel */}
      {showArchDrawer && (
        <ArchitectureDrawer
          architectures={snap.architectures || []}
          goals={snap.goals}
          tasks={snap.tasks}
          palette={palette}
          onClose={() => setShowArchDrawer(false)}
          onSelectGoal={(gid) => selectGoal(gid)}
          onSelectTask={(tid) => selectTask(tid)}
          onSaveArchitecture={async (payload) => {
            const saved = await api.saveArchitecture(payload);
            await board.refreshAll();
            return saved;
          }}
          onDeleteArchitecture={async (id) => {
            await api.deleteArchitecture(id);
            await board.refreshAll();
          }}
        />
      )}

      {/* Overlays */}
      {selectedGoal && (
        <GoalDrawer
          goal={selectedGoal}
          goals={snap.goals}
          tasks={snap.tasks}
          architectures={snap.architectures || []}
          agents={snap.project.agents || []}
          palette={palette}
          onClose={() => setSelectedGoalId(null)}
          onSelectGoal={(gid) => selectGoal(gid)}
          onSelectTask={(tid) => selectTask(tid)}
          onBranchChildGoal={(pg) => openCreateGoal(pg.id)}
          onBranchChildTask={(gid) => openCreateTask(gid, undefined)}
          onUpdateGoal={async (gid, patch) => {
            await api.updateGoal(gid, patch);
            await board.refreshAll();
          }}
          onDeleteGoal={async (gid) => {
            await api.deleteGoal(gid);
            await board.refreshAll();
          }}
        />
      )}

      {selectedTask && (
        <TaskDrawer
          task={selectedTask}
          goals={snap.goals}
          tasks={snap.tasks}
          architectures={snap.architectures || []}
          agents={snap.project.agents || []}
          comms={snap.comms || []}
          palette={palette}
          onClose={() => setSelectedTaskId(null)}
          onSelectTask={(tid) => selectTask(tid)}
          onSelectGoal={(gid) => selectGoal(gid)}
          onBranchSubtask={(tk) => openCreateTask(tk.goal_id, tk.id)}
          onAssign={async (tid, aid) => {
            await api.assignTask(tid, aid, 'user');
            await board.refreshAll();
          }}
          onClaim={async (tid, aid) => {
            await api.claimTask(tid, aid);
            await board.refreshAll();
          }}
          onRelease={async (tid) => {
            await api.releaseTask(tid, 'user', lang === 'en' ? 'Released from board' : '看板手动释放');
            await board.refreshAll();
          }}
          onComplete={async (tid, summary, commits) => {
            await api.completeTask(tid, { agent_id: 'user', summary, git_commits: commits });
            await board.refreshAll();
          }}
          onUpdate={async (tid, patch) => {
            await api.updateTask(tid, { ...patch, actor: 'user' });
            await board.refreshAll();
          }}
          onDelete={async (tid) => {
            await api.deleteTask(tid);
            await board.refreshAll();
          }}
        />
      )}

      {showCreateTask && (
        <CreateTaskModal
          goals={snap.goals}
          tasks={snap.tasks}
          agents={snap.project.agents || []}
          presetGoalId={presetGoalId}
          presetParentTaskId={presetParentTaskId}
          palette={palette}
          onClose={() => setShowCreateTask(false)}
          onCreated={board.refreshAll}
        />
      )}

      {showCreateGoal && (
        <CreateGoalModal
          goals={snap.goals}
          agents={snap.project.agents || []}
          presetParentGoalId={presetParentGoalId}
          palette={palette}
          onClose={() => setShowCreateGoal(false)}
          onCreated={board.refreshAll}
        />
      )}

      {showPromptModal && (
        <PromptInspectModal
          issues={snap.validation_issues || []}
          dispatches={board.dispatches}
          palette={palette}
          onClose={() => setShowPromptModal(false)}
        />
      )}

      {/* SSE Event Toasts */}
      {board.toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 space-y-1.5 max-w-sm font-mono-geek">
          {board.toasts.map((t) => (
            <div
              key={t.id}
              onClick={() => board.dismissToast(t.id)}
              className="px-3 py-2 border shadow-xl text-xs flex items-center gap-2 cursor-pointer"
              style={{
                backgroundColor: cfg.panelBgAlt,
                borderColor: t.type === 'error' ? cfg.danger : cfg.accent,
                color: t.type === 'error' ? '#fb7185' : cfg.textPrimary,
              }}
            >
              <Zap className="w-3.5 h-3.5 shrink-0" style={{ color: cfg.accentText }} />
              <span className="leading-snug">{t.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
