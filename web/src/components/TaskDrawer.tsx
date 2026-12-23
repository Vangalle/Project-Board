import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  Plus,
  RotateCcw,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { AgentConfig, ArchitectureDoc, CommMessage, G4Palette, Goal, Task, TaskStatus } from '../types';
import {
  formatDateTime,
  G4_PALETTES,
  getAgentColor,
  getStatusVisual,
  optionClass,
  STATUS_LABELS,
  STATUS_ORDER,
} from '../utils/format';
import { ArchNodePicker } from './ArchNodePicker';
import {
  formatGoalOptionLabel,
  formatTaskOptionLabel,
  getTaskSubtreeIds,
  orderGoalsTree,
  orderTasksTree,
} from '../utils/hierarchy';

interface Props {
  task: Task;
  goals: Goal[];
  tasks: Task[];
  architectures: ArchitectureDoc[];
  agents: AgentConfig[];
  comms: CommMessage[];
  palette: G4Palette;
  onClose: () => void;
  onSelectTask: (taskId: string) => void;
  onSelectGoal: (goalId: string) => void;
  onBranchSubtask: (task: Task) => void;
  onAssign: (taskId: string, agentId: string) => Promise<void>;
  onClaim: (taskId: string, agentId: string) => Promise<void>;
  onRelease: (taskId: string) => Promise<void>;
  onComplete: (taskId: string, summary: string, commits: string[]) => Promise<void>;
  onUpdate: (
    taskId: string,
    patch: {
      goal_id?: string;
      parent_task?: string;
      status?: TaskStatus;
      progress_note?: string;
      add_code_files?: { path: string; lines?: string }[];
      add_git_commits?: string[];
      arch_nodes?: string[];
    }
  ) => Promise<void>;
  onDelete: (taskId: string) => Promise<void>;
}

export const TaskDrawer: React.FC<Props> = ({
  task,
  goals,
  tasks,
  architectures,
  agents,
  comms,
  palette,
  onClose,
  onSelectTask,
  onSelectGoal,
  onBranchSubtask,
  onAssign,
  onClaim,
  onRelease,
  onComplete,
  onUpdate,
  onDelete,
}) => {
  const { lang, t, statusLabel } = useI18n();
  const [note, setNote] = useState('');
  const [newFile, setNewFile] = useState('');
  const [newCommit, setNewCommit] = useState('');
  const [claimAgent, setClaimAgent] = useState(task.assignee || agents[0]?.id || 'agent-backend');
  const [busy, setBusy] = useState(false);

  const cfg = G4_PALETTES[palette];
  const vis = getStatusVisual(task.effective_status, palette);
  const taskComms = comms.filter((c) => c.task_id === task.id);

  const orderedGoals = useMemo(() => orderGoalsTree(goals), [goals]);
  const blockedParentTaskIds = useMemo(() => getTaskSubtreeIds(tasks, task.id), [tasks, task.id]);
  const parentTaskCandidates = useMemo(
    () => orderTasksTree(tasks).filter((tk) => !blockedParentTaskIds.has(tk.id)),
    [tasks, blockedParentTaskIds]
  );
  const directSubtasks = useMemo(
    () => tasks.filter((tk) => tk.parent_task === task.id),
    [tasks, task.id]
  );

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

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
        <div
          className="sticky top-0 z-10 flex items-start justify-between gap-3 px-5 py-3.5 border-b"
          style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.border }}
        >
          <div className="min-w-0">
            <div className="flex items-center flex-wrap gap-1.5 text-xs mb-1">
              {task.goal_id && (
                <button
                  type="button"
                  onClick={() => onSelectGoal(task.goal_id)}
                  className="hover:underline cursor-pointer"
                  style={{ color: cfg.textMuted }}
                  title={task.goal_title || task.goal_id}
                >
                  {task.goal_id}
                </button>
              )}
              {task.parent_task && (
                <>
                  <ChevronRight className="w-3 h-3 opacity-45" />
                  <button
                    type="button"
                    onClick={() => onSelectTask(task.parent_task!)}
                    className="hover:underline cursor-pointer"
                    style={{ color: cfg.textSecondary }}
                    title={task.parent_task_title || task.parent_task}
                  >
                    {task.parent_task}
                  </button>
                </>
              )}
              {(task.goal_id || task.parent_task) && (
                <ChevronRight className="w-3 h-3 opacity-45" />
              )}
              <span className="font-bold" style={{ color: cfg.accentText }}>
                {task.id}
              </span>
              <span
                className="text-[10.5px] px-1.5 py-0.2 border font-semibold"
                style={{
                  backgroundColor: vis.badgeBg,
                  color: vis.badgeText,
                  borderColor: vis.badgeBorder,
                }}
              >
                {statusLabel(task.effective_status)}
              </span>
            </div>
            <h3 className="text-sm font-semibold font-sans-geek leading-snug">{task.title}</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 border cursor-pointer hover:bg-white/10"
            style={{ borderColor: cfg.border }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 flex-1 text-xs">
          {task.is_auto_stalled && (
            <div
              className="flex items-start gap-2 p-3 border stalled-hatch"
              style={{ borderColor: `${cfg.danger}88`, color: '#fb7185' }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">{t('stalledAlertTitle')}</div>
                <div className="opacity-85 font-sans-geek mt-0.5">
                  {lang === 'en'
                    ? `${Math.round(task.stalled_hours || 0)} ${t('stalledAlertDesc')}`
                    : `已超过 ${Math.round(task.stalled_hours || 0)} ${t('stalledAlertDesc')}`}
                </div>
              </div>
            </div>
          )}

          {/* Action Panel */}
          <div
            className="border p-3.5 space-y-3"
            style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border }}
          >
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('assignAgent')}</span>
                <select
                  disabled={busy}
                  value={task.assignee || ''}
                  onChange={(e) => runAction(() => onAssign(task.id, e.target.value))}
                  className="w-full px-2.5 py-1.5 border outline-none cursor-pointer"
                  style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border, color: cfg.textPrimary }}
                >
                  <option value="" className={optionClass(palette)}>{t('unassignedOption')}</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id} className={optionClass(palette)}>
                      @{a.id} ({a.name})
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('statusTag')}</span>
                <select
                  disabled={busy}
                  value={task.effective_status}
                  onChange={(e) =>
                    runAction(() => onUpdate(task.id, { status: e.target.value as TaskStatus }))
                  }
                  className="w-full px-2.5 py-1.5 border outline-none cursor-pointer"
                  style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border, color: cfg.textPrimary }}
                >
                  {STATUS_ORDER.map((st) => (
                    <option key={st} value={st} className={optionClass(palette)}>
                      {STATUS_LABELS[st].code} · {statusLabel(st)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('goalRefLabel')}</span>
                <select
                  disabled={busy}
                  value={task.goal_id || ''}
                  onChange={(e) => runAction(() => onUpdate(task.id, { goal_id: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border outline-none cursor-pointer"
                  style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border, color: cfg.textPrimary }}
                >
                  <option value="" className={optionClass(palette)}>NO_GOAL</option>
                  {orderedGoals.map((g) => (
                    <option key={g.id} value={g.id} className={optionClass(palette)}>
                      {formatGoalOptionLabel(g)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span style={{ color: cfg.textMuted }}>{t('parentTaskLabel')}</span>
                <select
                  disabled={busy}
                  value={task.parent_task || ''}
                  onChange={(e) => runAction(() => onUpdate(task.id, { parent_task: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border outline-none cursor-pointer"
                  style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border, color: cfg.textPrimary }}
                >
                  <option value="" className={optionClass(palette)}>
                    {t('topLevelTaskOption')}
                  </option>
                  {parentTaskCandidates.map((pt) => (
                    <option key={pt.id} value={pt.id} className={optionClass(palette)}>
                      {formatTaskOptionLabel(pt)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {task.effective_status !== 'completed' && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <div className="inline-flex">
                  <select
                    value={claimAgent}
                    onChange={(e) => setClaimAgent(e.target.value)}
                    className="px-2 py-1.5 border outline-none"
                    style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border, color: cfg.textPrimary }}
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id} className={optionClass(palette)}>@{a.id}</option>
                    ))}
                  </select>
                  <button
                    disabled={busy}
                    onClick={() => runAction(() => onClaim(task.id, claimAgent))}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-l-0 font-bold cursor-pointer"
                    style={{
                      borderColor: cfg.accent,
                      backgroundColor: cfg.accent,
                      color: cfg.accentContrast,
                    }}
                  >
                    <Zap className="w-3 h-3" /> {t('claimNow')}
                  </button>
                </div>

                <button
                  disabled={busy}
                  onClick={() => runAction(() => onComplete(task.id, note || (lang === 'en' ? 'Completed' : '验收完成'), []))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 border font-semibold cursor-pointer"
                  style={{ borderColor: `${cfg.success}77`, color: cfg.successText, backgroundColor: `${cfg.success}14` }}
                >
                  <CheckCircle2 className="w-3 h-3" /> {t('markComplete')}
                </button>

                {task.assignee && (
                  <button
                    disabled={busy}
                    onClick={() => runAction(() => onRelease(task.id))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border cursor-pointer"
                    style={{ borderColor: cfg.border, color: cfg.textMuted }}
                  >
                    <RotateCcw className="w-3 h-3" /> {t('releaseClaim')}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Assignment & Claim Provenance */}
          <div className="grid grid-cols-3 gap-2 text-[11px]">
            <div className="p-2 border" style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}>
              <div style={{ color: cfg.textMuted }}>{t('execAssignee')}</div>
              <div className="font-semibold mt-0.5" style={{ color: getAgentColor(task.assignee, agents, palette) }}>
                {task.assignee ? `@${task.assignee}` : t('unassignedText')}
              </div>
            </div>
            <div className="p-2 border" style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}>
              <div style={{ color: cfg.textMuted }}>{t('assignerSource')}</div>
              <div className="font-semibold mt-0.5" style={{ color: cfg.textPrimary }}>
                {task.claim_source === 'self'
                  ? t('selfClaimLabel')
                  : task.assigned_by
                  ? `@${task.assigned_by}`
                  : '--'}
              </div>
            </div>
            <div className="p-2 border" style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}>
              <div style={{ color: cfg.textMuted }}>{t('claimLocker')}</div>
              <div className="font-semibold mt-0.5" style={{ color: task.claimed_by ? cfg.accentText : cfg.textMuted }}>
                {task.claimed_by ? `@${task.claimed_by}` : t('notClaimed')}
              </div>
            </div>
          </div>

          {/* Timestamps */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            {[
              { k: t('created'), v: formatDateTime(task.created_at) },
              { k: t('started'), v: formatDateTime(task.started_at) },
              { k: t('active'), v: formatDateTime(task.last_activity_at) },
              { k: t('doneTime'), v: formatDateTime(task.completed_at) },
            ].map((it) => (
              <div
                key={it.k}
                className="p-2 border"
                style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
              >
                <div style={{ color: cfg.textMuted }}>{it.k}</div>
                <div className="font-semibold mt-0.5">{it.v}</div>
              </div>
            ))}
          </div>

          {/* Sub-tasks Multi-Level Branch Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-semibold flex items-center gap-1.5" style={{ color: cfg.textSecondary }}>
                <GitBranch className="w-3.5 h-3.5" style={{ color: cfg.accentText }} />
                {t('subtasksSection')} ({directSubtasks.length}
                {task.subtask_progress && task.subtask_progress.total > directSubtasks.length
                  ? ` / ${task.subtask_progress.total}`
                  : ''}
                )
              </div>
              <button
                type="button"
                onClick={() => onBranchSubtask(task)}
                className="inline-flex items-center gap-1 px-2 py-0.5 border font-semibold cursor-pointer"
                style={{
                  borderColor: cfg.accent,
                  backgroundColor: cfg.accentSoft,
                  color: cfg.accentText,
                }}
              >
                {t('addSubtaskBtn')}
              </button>
            </div>

            {task.subtask_progress && (
              <div className="flex items-center gap-2 text-[10.5px]">
                <div
                  className="flex-1 h-1.5 border overflow-hidden"
                  style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
                >
                  <div
                    className="h-full"
                    style={{
                      width: `${Math.min(100, task.subtask_progress.percent)}%`,
                      backgroundColor:
                        task.subtask_progress.percent >= 100 ? cfg.success : cfg.accent,
                    }}
                  />
                </div>
                <span style={{ color: cfg.textMuted }}>
                  {task.subtask_progress.completed}/{task.subtask_progress.total} (
                  {Math.round(task.subtask_progress.percent)}%)
                </span>
              </div>
            )}

            {directSubtasks.length === 0 ? (
              <div
                className="p-2.5 border border-dashed text-[11px]"
                style={{ borderColor: cfg.border, color: cfg.textMuted }}
              >
                {t('noSubtasks')}
              </div>
            ) : (
              <div className="space-y-1">
                {directSubtasks.map((st) => {
                  const svis = getStatusVisual(st.effective_status, palette);
                  return (
                    <button
                      type="button"
                      key={st.id}
                      onClick={() => onSelectTask(st.id)}
                      className="w-full text-left px-2.5 py-1.5 border flex items-center justify-between gap-2 hover:bg-white/5 cursor-pointer"
                      style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: svis.dot }}
                        />
                        <span className="font-semibold shrink-0">{st.id}</span>
                        <span className="font-sans-geek truncate">{st.title}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-[10px]">
                        {st.subtask_progress && (
                          <span style={{ color: cfg.textMuted }}>
                            [{st.subtask_progress.completed}/{st.subtask_progress.total}]
                          </span>
                        )}
                        <span
                          className="px-1.5 border"
                          style={{
                            backgroundColor: svis.badgeBg,
                            color: svis.badgeText,
                            borderColor: svis.badgeBorder,
                          }}
                        >
                          {statusLabel(st.effective_status)}
                        </span>
                        <ChevronRight className="w-3 h-3 opacity-50" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Linked Architecture Nodes (arch_nodes) */}
          <div className="p-3 border" style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}>
            <ArchNodePicker
              value={task.arch_nodes || []}
              architectures={architectures}
              palette={palette}
              disabled={busy}
              onChange={(next) => void runAction(() => onUpdate(task.id, { arch_nodes: next }))}
            />
          </div>

          {/* Code Files */}
          <div className="space-y-1.5">
            <div className="font-semibold flex items-center gap-1.5" style={{ color: cfg.textSecondary }}>
              <FileCode2 className="w-3.5 h-3.5" style={{ color: cfg.info }} />
              {t('codeFiles')} ({task.code_files?.length || 0})
            </div>
            {task.code_files?.map((cf) => (
              <div
                key={cf.path}
                className="flex items-center justify-between px-2.5 py-1.5 border"
                style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
              >
                <span className="truncate">
                  {cf.path}
                  {cf.lines ? `:${cf.lines}` : ''}
                </span>
                <span
                  className="text-[10px] ml-2 shrink-0"
                  style={{ color: cf.exists === false ? '#fb7185' : '#34d399' }}
                >
                  {cf.exists === false ? '[MISSING]' : '[OK]'}
                </span>
              </div>
            ))}
            <div className="flex gap-1.5">
              <input
                value={newFile}
                onChange={(e) => setNewFile(e.target.value)}
                placeholder="path/to/file.go"
                className="flex-1 px-2.5 py-1.5 border outline-none"
                style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
              />
              <button
                disabled={busy || !newFile.trim()}
                onClick={() =>
                  runAction(async () => {
                    await onUpdate(task.id, { add_code_files: [{ path: newFile.trim() }] });
                    setNewFile('');
                  })
                }
                className="px-2.5 border cursor-pointer"
                style={{ borderColor: cfg.borderStrong }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Git Commits */}
          <div className="space-y-1.5">
            <div className="font-semibold flex items-center gap-1.5" style={{ color: cfg.textSecondary }}>
              <GitCommitHorizontal className="w-3.5 h-3.5" style={{ color: cfg.accentText }} />
              {t('gitCommits')} ({task.enriched_commits?.length || 0})
            </div>
            {task.enriched_commits?.map((c) => (
              <div
                key={c.hash}
                className="p-2.5 border"
                style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
              >
                <div className="flex justify-between gap-2">
                  <span className="font-bold" style={{ color: cfg.info }}>{c.short_hash}</span>
                  <span style={{ color: cfg.textMuted }}>
                    {c.valid ? `${c.author} @ ${formatDateTime(c.date)}` : 'UNRESOLVED_SHA'}
                  </span>
                </div>
                {c.subject && <div className="mt-1 font-sans-geek">{c.subject}</div>}
              </div>
            ))}
            <div className="flex gap-1.5">
              <input
                value={newCommit}
                onChange={(e) => setNewCommit(e.target.value)}
                placeholder="git commit sha..."
                className="flex-1 px-2.5 py-1.5 border outline-none"
                style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
              />
              <button
                disabled={busy || !newCommit.trim()}
                onClick={() =>
                  runAction(async () => {
                    await onUpdate(task.id, { add_git_commits: [newCommit.trim()] });
                    setNewCommit('');
                  })
                }
                className="px-2.5 border cursor-pointer"
                style={{ borderColor: cfg.borderStrong }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Append Progress */}
          <div className="space-y-1.5">
            <div className="font-semibold" style={{ color: cfg.textSecondary }}>
              {t('appendLog')}
            </div>
            <div className="flex gap-1.5">
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('logPlaceholder')}
                className="flex-1 px-2.5 py-1.5 border outline-none font-sans-geek"
                style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
              />
              <button
                disabled={busy || !note.trim()}
                onClick={() =>
                  runAction(async () => {
                    await onUpdate(task.id, { progress_note: note.trim() });
                    setNote('');
                  })
                }
                className="px-3 border font-bold cursor-pointer"
                style={{
                  borderColor: cfg.accent,
                  backgroundColor: cfg.accent,
                  color: cfg.accentContrast,
                }}
              >
                {t('logBtn')}
              </button>
            </div>
          </div>

          {/* Raw Markdown */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]" style={{ color: cfg.textMuted }}>
              <span>{t('rawMarkdown')}</span>
              <span className="truncate max-w-[260px]">{task.file_path}</span>
            </div>
            <pre
              className="p-3 border whitespace-pre-wrap leading-relaxed overflow-x-auto text-[11.5px]"
              style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
            >
              {task.body || '(empty)'}
            </pre>
          </div>

          {/* Linked Comms */}
          {taskComms.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-semibold" style={{ color: cfg.textSecondary }}>
                {t('linkedComms')} ({taskComms.length})
              </div>
              {taskComms.map((c) => (
                <div
                  key={c.id}
                  className="p-2.5 border space-y-1"
                  style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
                >
                  <div className="flex justify-between">
                    <span style={{ color: getAgentColor(c.from_agent, agents, palette) }}>
                      @{c.from_agent} -&gt; @{c.to_agent}
                    </span>
                    <span style={{ color: cfg.textMuted }}>{formatDateTime(c.created_at)}</span>
                  </div>
                  <div className="font-sans-geek whitespace-pre-wrap">{c.body}</div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-3 border-t flex justify-end" style={{ borderColor: cfg.border }}>
            <button
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  const msg = lang === 'en' ? `Delete task ${task.id}?` : `确认删除任务 ${task.id}？`;
                  if (window.confirm(msg)) {
                    await onDelete(task.id);
                    onClose();
                  }
                })
              }
              className="inline-flex items-center gap-1 cursor-pointer"
              style={{ color: '#fb7185' }}
            >
              <Trash2 className="w-3.5 h-3.5" /> {t('deleteTaskFile')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
