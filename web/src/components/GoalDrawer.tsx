import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  GitBranch,
  Layers,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n, type I18nKey } from '../i18n';
import type { AgentConfig, ArchitectureDoc, G4Palette, Goal, GoalStatus, Task } from '../types';
import { G4_PALETTES, getAgentColor, getStatusVisual, optionClass } from '../utils/format';
import { ArchNodePicker } from './ArchNodePicker';
import {
  formatGoalOptionLabel,
  getGoalSubtreeIds,
  orderGoalsTree,
  orderTasksTree,
} from '../utils/hierarchy';

interface Props {
  goal: Goal;
  goals: Goal[];
  tasks: Task[];
  architectures: ArchitectureDoc[];
  agents: AgentConfig[];
  palette: G4Palette;
  onClose: () => void;
  onSelectGoal: (goalId: string) => void;
  onSelectTask: (taskId: string) => void;
  onBranchChildGoal: (parentGoal: Goal) => void;
  onBranchChildTask: (goalId: string) => void;
  onUpdateGoal: (
    goalId: string,
    patch: {
      title?: string;
      status?: GoalStatus;
      parent_goal?: string;
      inherits_from?: string[];
      timeline_branch?: string;
      era?: string;
      owner_agent?: string;
      arch_nodes?: string[];
      body?: string;
    }
  ) => Promise<void>;
  onDeleteGoal: (goalId: string) => Promise<void>;
}

const GOAL_STATUSES: GoalStatus[] = ['planned', 'active', 'completed', 'archived'];

export const GoalDrawer: React.FC<Props> = ({
  goal,
  goals,
  tasks,
  architectures,
  agents,
  palette,
  onClose,
  onSelectGoal,
  onSelectTask,
  onBranchChildGoal,
  onBranchChildTask,
  onUpdateGoal,
  onDeleteGoal,
}) => {
  const { lang, t, statusLabel } = useI18n();
  const cfg = G4_PALETTES[palette];
  const optCls = optionClass(palette);

  const [title, setTitle] = useState(goal.title);
  const [status, setStatus] = useState<GoalStatus>(goal.status);
  const [parentGoal, setParentGoal] = useState(goal.parent_goal || '');
  const [branch, setBranch] = useState(goal.timeline_branch || 'main');
  const [era, setEra] = useState(goal.era || '');
  const [owner, setOwner] = useState(goal.owner_agent || '');
  const [inheritsFrom, setInheritsFrom] = useState<string[]>(goal.inherits_from || []);
  const [archNodes, setArchNodes] = useState<string[]>(goal.arch_nodes || []);
  const [body, setBody] = useState(goal.body || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    setTitle(goal.title);
    setStatus(goal.status);
    setParentGoal(goal.parent_goal || '');
    setBranch(goal.timeline_branch || 'main');
    setEra(goal.era || '');
    setOwner(goal.owner_agent || '');
    setInheritsFrom(goal.inherits_from || []);
    setArchNodes(goal.arch_nodes || []);
    setBody(goal.body || '');
    setErr('');
  }, [goal.id, goal.updated_at]);

  const orderedGoals = useMemo(() => orderGoalsTree(goals), [goals]);
  const blockedParentIds = useMemo(() => getGoalSubtreeIds(goals, goal.id), [goals, goal.id]);
  const parentCandidates = useMemo(
    () => orderedGoals.filter((g) => !blockedParentIds.has(g.id)),
    [orderedGoals, blockedParentIds]
  );

  const childGoals = useMemo(
    () => orderedGoals.filter((g) => g.parent_goal === goal.id),
    [orderedGoals, goal.id]
  );

  const directTasks = useMemo(
    () => orderTasksTree(tasks.filter((tk) => tk.goal_id === goal.id)),
    [tasks, goal.id]
  );

  const goalById = useMemo(() => new Map(goals.map((g) => [g.id, g])), [goals]);

  const toggleInherit = (id: string) => {
    setInheritsFrom((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setErr('');
    try {
      await onUpdateGoal(goal.id, {
        title: title.trim(),
        status,
        parent_goal: parentGoal,
        inherits_from: inheritsFrom,
        timeline_branch: branch.trim() || 'main',
        era: era.trim(),
        owner_agent: owner,
        arch_nodes: archNodes,
        body,
      });
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'UPDATE_FAILED');
    } finally {
      setBusy(false);
    }
  };

  const inputStyle = {
    backgroundColor: cfg.rootBg,
    borderColor: cfg.border,
    color: cfg.textPrimary,
  };

  const pct = Math.round(goal.progress?.percent || 0);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/65 font-mono-geek">
      <div className="flex-1" onClick={onClose} />
      <div
        className="w-full max-w-xl h-full overflow-y-auto border-l flex flex-col"
        style={{
          backgroundColor: cfg.panelBg,
          borderColor: cfg.borderStrong,
          color: cfg.textPrimary,
        }}
      >
        {/* Sticky Header */}
        <div
          className="sticky top-0 z-10 flex items-start justify-between gap-3 px-5 py-3.5 border-b"
          style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.border }}
        >
          <div className="min-w-0">
            {/* Breadcrumb Path */}
            <div className="flex items-center flex-wrap gap-1 text-[10.5px] mb-1">
              <span style={{ color: cfg.textMuted }}>ROOT</span>
              {(goal.ancestor_ids || []).map((aid) => {
                const ag = goalById.get(aid);
                return (
                  <React.Fragment key={aid}>
                    <ChevronRight className="w-3 h-3 opacity-45" />
                    <button
                      type="button"
                      onClick={() => onSelectGoal(aid)}
                      className="hover:underline cursor-pointer"
                      style={{ color: cfg.textSecondary }}
                      title={ag?.title}
                    >
                      {aid}
                    </button>
                  </React.Fragment>
                );
              })}
              <ChevronRight className="w-3 h-3 opacity-45" />
              <span className="font-bold" style={{ color: cfg.accentText }}>
                {goal.id}
              </span>
              <span
                className="text-[9.5px] px-1.5 border"
                style={{
                  borderColor: `${cfg.accent}66`,
                  color: cfg.accentText,
                  backgroundColor: cfg.accentSoft,
                }}
              >
                L{(goal.depth || 0) + 1}
              </span>
              <span
                className="text-[10px] px-1.5 border"
                style={{ borderColor: cfg.border, color: cfg.textSecondary }}
              >
                {t(`goalStatus_${goal.status}` as I18nKey)}
              </span>
            </div>
            <h3 className="text-sm font-semibold font-sans-geek leading-snug">{goal.title}</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 border cursor-pointer hover:bg-white/10"
            style={{ borderColor: cfg.border }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 flex-1 text-xs">
          {/* Roll-up Progress Bar */}
          <div
            className="p-3 border space-y-2"
            style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
          >
            <div className="flex items-center justify-between">
              <span style={{ color: cfg.textMuted }}>
                {t('progress')} ({goal.progress.completed}/{goal.progress.total})
              </span>
              <span
                className="font-bold"
                style={{ color: pct >= 100 ? cfg.success : cfg.accentText }}
              >
                {pct}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden" style={{ backgroundColor: cfg.panelBg }}>
              <div
                className="h-full transition-all"
                style={{
                  width: `${Math.min(100, pct)}%`,
                  backgroundColor: pct >= 100 ? cfg.success : cfg.accent,
                }}
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <span style={{ color: cfg.textMuted }}>
                {childGoals.length} {lang === 'en' ? 'child goals' : '个子分目标'} ·{' '}
                {directTasks.length} {lang === 'en' ? 'direct tasks' : '个直属任务'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onBranchChildGoal(goal)}
                  className="inline-flex items-center gap-1 px-2 py-1 border font-semibold cursor-pointer"
                  style={{
                    borderColor: cfg.accent,
                    backgroundColor: cfg.accentSoft,
                    color: cfg.accentText,
                  }}
                >
                  <GitBranch className="w-3 h-3" /> {t('branchChildGoalBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => onBranchChildTask(goal.id)}
                  className="inline-flex items-center gap-1 px-2 py-1 border font-semibold cursor-pointer"
                  style={{
                    borderColor: cfg.borderStrong,
                    backgroundColor: cfg.panelBg,
                    color: cfg.textPrimary,
                  }}
                >
                  <Plus className="w-3 h-3" /> {t('branchChildTaskBtn')}
                </button>
              </div>
            </div>
          </div>

          {/* Direct Child Goals Branch List */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold flex items-center gap-1.5" style={{ color: cfg.textSecondary }}>
                <Layers className="w-3.5 h-3.5" style={{ color: cfg.accentText }} />
                {t('childGoalsSection')} ({childGoals.length})
              </span>
              <button
                type="button"
                onClick={() => onBranchChildGoal(goal)}
                className="text-[11px] px-2 py-0.5 border cursor-pointer hover:bg-white/10"
                style={{ borderColor: cfg.border, color: cfg.accentText }}
              >
                {t('branchChildGoalBtn')}
              </button>
            </div>
            {childGoals.length === 0 ? (
              <div
                className="p-2.5 border border-dashed text-[11px]"
                style={{ borderColor: cfg.border, color: cfg.textMuted }}
              >
                {t('noChildGoals')}
              </div>
            ) : (
              <div className="space-y-1">
                {childGoals.map((cg) => {
                  const cpct = Math.round(cg.progress?.percent || 0);
                  return (
                    <button
                      type="button"
                      key={cg.id}
                      onClick={() => onSelectGoal(cg.id)}
                      className="w-full text-left px-2.5 py-2 border flex items-center justify-between gap-2 hover:bg-white/5 cursor-pointer"
                      style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-bold shrink-0" style={{ color: cfg.accentText }}>
                          {cg.id}
                        </span>
                        <span className="font-sans-geek truncate">{cg.title}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[10.5px]">
                        {(cg.child_goal_count || 0) > 0 && (
                          <span style={{ color: cfg.textMuted }}>
                            +{cg.child_goal_count}G
                          </span>
                        )}
                        <span style={{ color: cpct >= 100 ? cfg.success : cfg.textSecondary }}>
                          {cg.progress.completed}/{cg.progress.total} ({cpct}%)
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 opacity-50" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Direct Tasks List */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: cfg.textSecondary }}>
                {t('directTasksSection')} ({directTasks.length})
              </span>
              <button
                type="button"
                onClick={() => onBranchChildTask(goal.id)}
                className="text-[11px] px-2 py-0.5 border cursor-pointer hover:bg-white/10"
                style={{ borderColor: cfg.border, color: cfg.textPrimary }}
              >
                {t('branchChildTaskBtn')}
              </button>
            </div>
            {directTasks.length === 0 ? (
              <div
                className="p-2.5 border border-dashed text-[11px]"
                style={{ borderColor: cfg.border, color: cfg.textMuted }}
              >
                {t('noDirectTasks')}
              </div>
            ) : (
              <div className="space-y-1">
                {directTasks.map((tk) => {
                  const vis = getStatusVisual(tk.effective_status, palette);
                  const indent = Math.min(tk.depth || 0, 4) * 14;
                  return (
                    <button
                      type="button"
                      key={tk.id}
                      onClick={() => onSelectTask(tk.id)}
                      className="w-full text-left px-2.5 py-1.5 border flex items-center justify-between gap-2 hover:bg-white/5 cursor-pointer"
                      style={{
                        borderColor: cfg.border,
                        backgroundColor: cfg.rootBg,
                        paddingLeft: 10 + indent,
                      }}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {(tk.depth || 0) > 0 && (
                          <span className="opacity-45 text-[10px]">└</span>
                        )}
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: vis.dot }}
                        />
                        <span className="font-semibold shrink-0">{tk.id}</span>
                        <span className="font-sans-geek truncate">{tk.title}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-[10px]">
                        {tk.subtask_progress && (
                          <span style={{ color: cfg.textMuted }}>
                            [{tk.subtask_progress.completed}/{tk.subtask_progress.total}]
                          </span>
                        )}
                        <span
                          className="px-1.5 border"
                          style={{
                            backgroundColor: vis.badgeBg,
                            color: vis.badgeText,
                            borderColor: vis.badgeBorder,
                          }}
                        >
                          {statusLabel(tk.effective_status)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Edit Form */}
          <form onSubmit={handleSave} className="space-y-3 pt-3 border-t" style={{ borderColor: cfg.border }}>
            {err && (
              <div className="p-2 border" style={{ borderColor: cfg.danger, color: '#fb7185' }}>
                ERR: {err}
              </div>
            )}

            <label className="block space-y-1">
              <span style={{ color: cfg.textMuted }}>{t('goalTitleLabel')}</span>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 border outline-none font-sans-geek"
                style={inputStyle}
              />
            </label>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('parentGoalLabel')}</span>
                <select
                  value={parentGoal}
                  onChange={(e) => setParentGoal(e.target.value)}
                  className="w-full px-2 py-1.5 border outline-none"
                  style={inputStyle}
                >
                  <option value="" className={optCls}>
                    {t('rootProjectOption')}
                  </option>
                  {parentCandidates.map((pg) => (
                    <option key={pg.id} value={pg.id} className={optCls}>
                      {formatGoalOptionLabel(pg)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('goalStatusLabel')}</span>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as GoalStatus)}
                  className="w-full px-2 py-1.5 border outline-none"
                  style={inputStyle}
                >
                  {GOAL_STATUSES.map((st) => (
                    <option key={st} value={st} className={optCls}>
                      {st} · {t(`goalStatus_${st}` as I18nKey)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="block space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('timelineBranchLabel')}</span>
                <input
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  className="w-full px-2 py-1.5 border outline-none"
                  style={inputStyle}
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('eraLabel')}</span>
                <input
                  value={era}
                  onChange={(e) => setEra(e.target.value)}
                  className="w-full px-2 py-1.5 border outline-none"
                  style={inputStyle}
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('ownerAgentLabel')}</span>
                <select
                  value={owner}
                  onChange={(e) => setOwner(e.target.value)}
                  className="w-full px-2 py-1.5 border outline-none"
                  style={inputStyle}
                >
                  <option value="" className={optCls}>
                    none
                  </option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id} className={optCls}>
                      @{a.id}
                    </option>
                  ))}
                  {owner && !agents.some((a) => a.id === owner) && (
                    <option value={owner} className={optCls}>
                      @{owner}
                    </option>
                  )}
                </select>
              </label>
            </div>

            {goals.length > 1 && (
              <div className="space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('inheritsFromHint')}</span>
                <div className="flex flex-wrap gap-1.5">
                  {orderedGoals
                    .filter((g) => g.id !== goal.id)
                    .map((g) => {
                      const sel = inheritsFrom.includes(g.id);
                      return (
                        <button
                          type="button"
                          key={g.id}
                          onClick={() => toggleInherit(g.id)}
                          className="px-2 py-0.5 border cursor-pointer"
                          style={{
                            borderColor: sel ? cfg.accent : cfg.border,
                            backgroundColor: sel ? cfg.accentSoft : cfg.rootBg,
                            color: sel ? cfg.accentText : cfg.textMuted,
                          }}
                        >
                          {g.id}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}

            <ArchNodePicker
              value={archNodes}
              architectures={architectures}
              palette={palette}
              disabled={busy}
              onChange={setArchNodes}
            />

            <label className="block space-y-1">
              <span style={{ color: cfg.textMuted }}>{t('goalDescLabel')}</span>
              <textarea
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full px-2.5 py-2 border outline-none font-sans-geek"
                style={inputStyle}
              />
            </label>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const msg =
                    lang === 'en'
                      ? `Delete sub-goal ${goal.id}? Child sub-goals will be re-parented automatically.`
                      : `确认删除分目标 ${goal.id}？（其下级子分目标将自动上移挂接到父级）`;
                  if (!window.confirm(msg)) return;
                  setBusy(true);
                  try {
                    await onDeleteGoal(goal.id);
                    onClose();
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1 cursor-pointer"
                style={{ color: '#fb7185' }}
              >
                <Trash2 className="w-3.5 h-3.5" /> {t('deleteGoalFile')}
              </button>

              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 border font-bold cursor-pointer"
                style={{
                  borderColor: cfg.accent,
                  backgroundColor: cfg.accent,
                  color: cfg.accentContrast,
                }}
              >
                <Save className="w-3.5 h-3.5" />
                {busy ? t('saving') : t('saveGoalChanges')}
              </button>
            </div>
          </form>

          {goal.owner_agent && (
            <div className="text-[10.5px] flex justify-between" style={{ color: cfg.textMuted }}>
              <span>
                OWNER:{' '}
                <strong style={{ color: getAgentColor(goal.owner_agent, agents, palette) }}>
                  @{goal.owner_agent}
                </strong>
              </span>
              <span className="truncate max-w-[260px]">{goal.file_path}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
