import React, { useState } from 'react';
import { GitBranch, Zap } from 'lucide-react';
import { useI18n } from '../i18n';
import type {
  AgentConfig,
  G4Palette,
  SwimlaneGroupBy,
  SwimlaneView as SwimlaneViewData,
  Task,
  TaskStatus,
} from '../types';
import { G4_PALETTES, getStatusVisual, STATUS_LABELS, STATUS_ORDER } from '../utils/format';
import { TaskCard } from './TaskCard';

interface Props {
  data: SwimlaneViewData;
  agents: AgentConfig[];
  groupBy: SwimlaneGroupBy;
  palette: G4Palette;
  onChangeGroupBy: (g: SwimlaneGroupBy) => void;
  onSelectTask: (task: Task) => void;
  onSelectGoal?: (goalId: string) => void;
  onBranchChildGoal?: (parentGoalId: string) => void;
  onQuickAssign: (taskId: string, agentId: string) => void;
  onDropCell: (
    taskId: string,
    laneId: string,
    status: TaskStatus,
    groupBy: SwimlaneGroupBy
  ) => void;
}

export const SwimlaneView: React.FC<Props> = ({
  data,
  agents,
  groupBy,
  palette,
  onChangeGroupBy,
  onSelectTask,
  onSelectGoal,
  onBranchChildGoal,
  onQuickAssign,
  onDropCell,
}) => {
  const { t, statusLabel } = useI18n();
  const [overKey, setOverKey] = useState<string | null>(null);
  const cfg = G4_PALETTES[palette];

  const handleDragStart = (e: React.DragEvent, task: Task) => {
    e.dataTransfer.setData('text/plain', task.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div className="flex flex-col h-full">
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-b font-mono-geek text-xs"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
      >
        <div className="flex items-center gap-2 flex-wrap">
          <span style={{ color: cfg.textMuted }}>{t('swimlaneBy')}</span>
          {(
            [
              { id: 'goal', label: t('groupGoal') },
              { id: 'agent', label: t('groupAgent') },
              { id: 'priority', label: t('groupPriority') },
            ] as const
          ).map((opt) => {
            const active = groupBy === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => onChangeGroupBy(opt.id)}
                className="px-2.5 py-1 border transition cursor-pointer"
                style={{
                  backgroundColor: active ? cfg.textPrimary : cfg.rootBg,
                  color: active ? cfg.rootBg : cfg.textSecondary,
                  borderColor: active ? cfg.textPrimary : cfg.border,
                  fontWeight: active ? 700 : 400,
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {groupBy === 'agent' && (
          <span
            className="inline-flex items-center gap-1 px-2.5 py-1 border text-[11px]"
            style={{
              borderColor: `${cfg.accent}66`,
              color: cfg.accentText,
              backgroundColor: cfg.accentSoft,
            }}
          >
            <Zap className="w-3 h-3" /> {t('swimlaneAgentHint')}
          </span>
        )}
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-3.5">
        <div
          className="grid grid-cols-5 gap-3 min-w-[1140px] px-3 py-2 border font-mono-geek text-[11px] font-semibold"
          style={{
            backgroundColor: cfg.panelBgAlt,
            borderColor: cfg.border,
            color: cfg.textPrimary,
          }}
        >
          {STATUS_ORDER.map((st) => {
            const vis = getStatusVisual(st, palette);
            return (
              <div key={st} className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: vis.dot }} />
                <span>{statusLabel(st)}</span>
                <span className="opacity-45 text-[10px]">{STATUS_LABELS[st].code}</span>
              </div>
            );
          })}
        </div>

        {data.lanes.length === 0 && (
          <div
            className="p-10 border border-dashed text-center font-mono-geek text-xs"
            style={{ borderColor: cfg.borderStrong, color: cfg.textMuted, backgroundColor: cfg.panelBg }}
          >
            {t('swimlaneEmpty')}
          </div>
        )}

        {data.lanes.map((lane) => {
          const pct = lane.progress ? Math.round(lane.progress.percent) : 0;
          const autoClaim = Boolean(lane.meta?.auto_claim);
          const depth = groupBy === 'goal' ? Number(lane.meta?.depth || 0) : 0;
          const parentGoal = groupBy === 'goal' ? String(lane.meta?.parent_goal || '') : '';
          const childGoalCount = groupBy === 'goal' ? Number(lane.meta?.child_goal_count || 0) : 0;
          const isRealGoal = groupBy === 'goal' && lane.id !== '_orphan';

          return (
            <div
              key={lane.id}
              className="min-w-[1140px] border overflow-hidden"
              style={{
                backgroundColor: cfg.panelBg,
                borderColor: cfg.border,
                marginLeft: Math.min(depth, 4) * 20,
                borderLeftWidth: depth > 0 ? 3 : 1,
                borderLeftColor: depth > 0 ? cfg.accent : cfg.border,
              }}
            >
              <div
                className="flex items-center justify-between gap-4 px-4 py-2.5 border-b font-mono-geek"
                style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.border }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {depth > 0 && (
                    <span className="text-[11px] opacity-55 shrink-0">└─</span>
                  )}
                  <button
                    type="button"
                    disabled={!isRealGoal || !onSelectGoal}
                    onClick={() => isRealGoal && onSelectGoal?.(lane.id)}
                    className={`text-xs font-bold px-2 py-0.5 border ${
                      isRealGoal && onSelectGoal ? 'cursor-pointer hover:brightness-110' : ''
                    }`}
                    style={{
                      borderColor: `${cfg.accent}66`,
                      color: cfg.accentText,
                      backgroundColor: cfg.accentSoft,
                    }}
                  >
                    {lane.id}
                  </button>
                  {parentGoal && (
                    <span
                      className="text-[10px] px-1.5 py-0.2 border shrink-0"
                      style={{ borderColor: cfg.border, color: cfg.textMuted }}
                    >
                      ⊂ {parentGoal}
                    </span>
                  )}
                  {childGoalCount > 0 && (
                    <span
                      className="text-[10px] px-1.5 py-0.2 border shrink-0"
                      style={{ borderColor: `${cfg.info}55`, color: cfg.info }}
                    >
                      +{childGoalCount}G
                    </span>
                  )}
                  <span
                    onClick={() => isRealGoal && onSelectGoal?.(lane.id)}
                    className={`text-xs font-semibold truncate font-sans-geek ${
                      isRealGoal && onSelectGoal ? 'cursor-pointer hover:underline' : ''
                    }`}
                    style={{ color: cfg.textPrimary }}
                  >
                    {lane.title}
                  </span>
                  {lane.subtitle && (
                    <span className="text-[11px] truncate" style={{ color: cfg.textMuted }}>
                      // {lane.subtitle}
                    </span>
                  )}
                  {isRealGoal && onBranchChildGoal && (
                    <button
                      type="button"
                      onClick={() => onBranchChildGoal(lane.id)}
                      title={t('branchGoalTip')}
                      className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 border cursor-pointer hover:bg-white/10 shrink-0"
                      style={{ borderColor: `${cfg.accent}55`, color: cfg.accentText }}
                    >
                      <GitBranch className="w-2.5 h-2.5" /> +G
                    </button>
                  )}
                  {autoClaim && (
                    <span
                      className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.2 border"
                      style={{ borderColor: `${cfg.success}66`, color: '#34d399' }}
                    >
                      <Zap className="w-2.5 h-2.5" /> AUTO_CLAIM
                    </span>
                  )}
                </div>

                {lane.progress && (
                  <div className="flex items-center gap-2.5 shrink-0 text-xs">
                    <div
                      className="w-28 h-1.5 border overflow-hidden"
                      style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
                    >
                      <div
                        className="h-full transition-all"
                        style={{
                          width: `${Math.min(100, pct)}%`,
                          backgroundColor: pct >= 100 ? cfg.success : cfg.accent,
                        }}
                      />
                    </div>
                    <span style={{ color: cfg.textSecondary }}>
                      {lane.progress.completed}/{lane.progress.total} ({pct}%)
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-5 gap-3 p-3">
                {STATUS_ORDER.map((st) => {
                  const cellKey = `${lane.id}::${st}`;
                  const cellTasks = lane.columns[st] || [];
                  const isOver = overKey === cellKey;

                  return (
                    <div
                      key={cellKey}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (overKey !== cellKey) setOverKey(cellKey);
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          setOverKey(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setOverKey(null);
                        const taskId = e.dataTransfer.getData('text/plain');
                        if (taskId) onDropCell(taskId, lane.id, st, groupBy);
                      }}
                      className="min-h-[96px] p-2 space-y-2 border transition-colors"
                      style={{
                        backgroundColor: isOver ? cfg.accentSoft : cfg.rootBg,
                        borderColor: isOver ? cfg.accent : cfg.border,
                      }}
                    >
                      {cellTasks.map((task) => (
                        <TaskCard
                          key={task.id}
                          task={task}
                          agents={agents}
                          palette={palette}
                          compact
                          onSelect={onSelectTask}
                          onQuickAssign={onQuickAssign}
                          onDragStart={handleDragStart}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
