import React from 'react';
import { AlertTriangle, FileCode2, GitBranch, GitCommitHorizontal, Terminal, Zap } from 'lucide-react';
import { useI18n } from '../i18n';
import type { AgentConfig, G4Palette, Task } from '../types';
import {
  formatRelativeTime,
  G4_PALETTES,
  getAgentColor,
  getAgentName,
  getStatusVisual,
  optionClass,
  priorityStyle,
} from '../utils/format';

interface Props {
  task: Task;
  agents: AgentConfig[];
  palette: G4Palette;
  compact?: boolean;
  onSelect: (task: Task) => void;
  onQuickAssign: (taskId: string, agentId: string) => void;
  onDragStart: (e: React.DragEvent, task: Task) => void;
}

export const TaskCard: React.FC<Props> = ({
  task,
  agents,
  palette,
  compact = false,
  onSelect,
  onQuickAssign,
  onDragStart,
}) => {
  const { lang, t, statusLabel } = useI18n();
  const cfg = G4_PALETTES[palette];
  const vis = getStatusVisual(task.effective_status, palette);
  const pr = priorityStyle(task.priority, palette);
  const agentCol = getAgentColor(task.assignee, agents, palette);

  return (
    <div
      draggable
      onDragStart={(e) => onDragStart(e, task)}
      onClick={() => onSelect(task)}
      className={`group relative border transition-all cursor-pointer select-none font-sans-geek ${
        compact ? 'p-2.5' : 'p-3'
      } ${task.is_auto_stalled ? 'stalled-hatch' : ''}`}
      style={{
        backgroundColor: cfg.cardBg,
        borderColor: task.is_auto_stalled ? `${cfg.danger}88` : cfg.border,
        borderLeftWidth: 3,
        borderLeftColor: vis.dot,
      }}
    >
      {/* Row 1: ID + Goal + Priority + Stalled */}
      <div className="flex items-center justify-between gap-1.5 mb-1.5 font-mono-geek text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: vis.dot }}
          />
          <span className="font-semibold" style={{ color: cfg.textPrimary }}>
            {task.id}
          </span>
          {task.goal_id && (
            <span
              className="text-[10px] px-1 border truncate max-w-[78px]"
              style={{
                borderColor: cfg.border,
                color: cfg.textMuted,
                backgroundColor: cfg.panelBgAlt,
              }}
              title={task.goal_title || task.goal_id}
            >
              {task.goal_id}
            </span>
          )}
          {task.parent_task && (
            <span
              className="text-[10px] px-1 border truncate max-w-[72px]"
              style={{
                borderColor: `${cfg.info}55`,
                color: cfg.info,
                backgroundColor: `${cfg.info}12`,
              }}
              title={task.parent_task_title ? `↳ ${task.parent_task} ${task.parent_task_title}` : `↳ ${task.parent_task}`}
            >
              ↳{task.parent_task}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {task.is_auto_stalled && (
            <span
              className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.2 border font-semibold"
              style={{
                color: cfg.dangerText,
                borderColor: `${cfg.danger}88`,
                backgroundColor: `${cfg.danger}1a`,
              }}
              title={
                lang === 'en'
                  ? `In progress idle > 3 days (${Math.round(task.stalled_hours || 0)}h)`
                  : `任务中超过 3 天未推进 (${Math.round(task.stalled_hours || 0)}h)`
              }
            >
              <AlertTriangle className="w-2.5 h-2.5" />
              {Math.round((task.stalled_hours || 0) / 24)}D
            </span>
          )}
          <span
            className="text-[10px] font-bold px-1.5 py-0.2 border"
            style={{
              backgroundColor: pr.bg,
              color: pr.fg,
              borderColor: pr.border,
            }}
          >
            {task.priority || 'P2'}
          </span>
        </div>
      </div>

      {/* Row 2: Title */}
      <div
        className="text-[13px] font-medium leading-snug mb-2.5 tracking-tight"
        style={{ color: cfg.textPrimary }}
      >
        {task.title}
      </div>

      {/* Row 3: Status Tag + Claim Lock */}
      <div className="flex items-center flex-wrap gap-1.5 mb-2.5 font-mono-geek">
        <span
          className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 border font-medium"
          style={{
            backgroundColor: vis.badgeBg,
            color: vis.badgeText,
            borderColor: vis.badgeBorder,
          }}
        >
          {statusLabel(task.effective_status)}
        </span>

        {task.claimed_by && task.effective_status === 'in_progress' && (
          <span
            className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 border"
            style={{
              borderColor: `${cfg.accent}55`,
              color: cfg.accentText,
              backgroundColor: cfg.accentSoft,
            }}
          >
            <Zap className="w-2.5 h-2.5" />
            {task.claim_source === 'self' ? t('selfClaimed') : t('claimed')}
          </span>
        )}

        {task.subtask_progress && (
          <span
            className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 border"
            style={{
              borderColor:
                task.subtask_progress.percent >= 100 ? `${cfg.success}66` : cfg.borderStrong,
              color:
                task.subtask_progress.percent >= 100 ? cfg.successText : cfg.textSecondary,
              backgroundColor: cfg.panelBgAlt,
            }}
            title={
              lang === 'en'
                ? `Sub-tasks: ${task.subtask_progress.completed}/${task.subtask_progress.total}`
                : `下级子任务进度: ${task.subtask_progress.completed}/${task.subtask_progress.total}`
            }
          >
            <GitBranch className="w-2.5 h-2.5" />
            {task.subtask_progress.completed}/{task.subtask_progress.total}
          </span>
        )}

        {task.claim_source === 'assigned' && task.assigned_by && (
          <span
            className="inline-flex items-center text-[10px] px-1.5 py-0.5 border"
            style={{
              borderColor: cfg.border,
              color: cfg.textMuted,
              backgroundColor: cfg.panelBgAlt,
            }}
            title={lang === 'en' ? `Assigned by @${task.assigned_by}` : `分配者: @${task.assigned_by}`}
          >
            by @{task.assigned_by}
          </span>
        )}
      </div>

      {/* Row 4: Code Files & Git Commits */}
      {!compact &&
        ((task.code_files && task.code_files.length > 0) ||
          (task.enriched_commits && task.enriched_commits.length > 0)) && (
          <div className="flex flex-wrap gap-1 mb-2.5 font-mono-geek text-[10px]">
            {task.code_files?.slice(0, 2).map((cf) => (
              <span
                key={cf.path}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 border max-w-full truncate"
                style={{
                  borderColor: cfg.border,
                  backgroundColor: cfg.panelBg,
                  color: cfg.textMuted,
                }}
                title={cf.path}
              >
                <FileCode2 className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate max-w-[125px]">{cf.path.split('/').pop()}</span>
              </span>
            ))}
            {task.enriched_commits?.slice(0, 2).map((c) => (
              <span
                key={c.hash}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 border"
                style={{
                  borderColor: `${cfg.info}55`,
                  color: cfg.info,
                  backgroundColor: `${cfg.info}14`,
                }}
                title={c.subject || c.hash}
              >
                <GitCommitHorizontal className="w-2.5 h-2.5 shrink-0" />
                {c.short_hash}
              </span>
            ))}
          </div>
        )}

      {/* Row 5: Inline Agent Assigner + Relative Timestamp */}
      <div
        className="flex items-center justify-between gap-2 pt-2 border-t font-mono-geek text-[10.5px]"
        style={{ borderColor: cfg.border }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1 min-w-0">
          <Terminal className="w-3 h-3 shrink-0" style={{ color: agentCol }} />
          <select
            value={task.assignee || ''}
            onChange={(e) => onQuickAssign(task.id, e.target.value)}
            title={t('assignTip')}
            className="bg-transparent outline-none cursor-pointer truncate max-w-[126px] font-medium"
            style={{ color: agentCol }}
          >
            <option value="" className={optionClass(palette)}>
              {t('unassignedOption')}
            </option>
            {agents.map((a) => (
              <option key={a.id} value={a.id} className={optionClass(palette)}>
                @{a.id}
              </option>
            ))}
            {task.assignee && !agents.some((a) => a.id === task.assignee) && (
              <option value={task.assignee} className={optionClass(palette)}>
                @{getAgentName(task.assignee, agents)}
              </option>
            )}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0" style={{ color: cfg.textMuted }}>
          {compact && (task.code_files?.length || 0) > 0 && (
            <span className="inline-flex items-center gap-0.5">
              <FileCode2 className="w-2.5 h-2.5" />
              {task.code_files?.length}
            </span>
          )}
          {compact && (task.git_commits?.length || 0) > 0 && (
            <span className="inline-flex items-center gap-0.5">
              <GitCommitHorizontal className="w-2.5 h-2.5" />
              {task.git_commits?.length}
            </span>
          )}
          <span>{formatRelativeTime(task.last_activity_at)}</span>
        </div>
      </div>
    </div>
  );
};
