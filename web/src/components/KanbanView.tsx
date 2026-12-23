import React, { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { useI18n } from '../i18n';
import type { AgentConfig, G4Palette, Goal, Task, TaskStatus } from '../types';
import { G4_PALETTES, getStatusVisual, optionClass, STATUS_LABELS, STATUS_ORDER } from '../utils/format';
import { formatGoalOptionLabel, getGoalSubtreeIds, orderGoalsTree } from '../utils/hierarchy';
import { TaskCard } from './TaskCard';

interface Props {
  tasks: Task[];
  goals: Goal[];
  agents: AgentConfig[];
  palette: G4Palette;
  onSelectTask: (task: Task) => void;
  onQuickAssign: (taskId: string, agentId: string) => void;
  onDropStatus: (taskId: string, newStatus: TaskStatus) => void;
  onOpenCreateTask: (presetGoalId?: string) => void;
}

export const KanbanView: React.FC<Props> = ({
  tasks,
  goals,
  agents,
  palette,
  onSelectTask,
  onQuickAssign,
  onDropStatus,
  onOpenCreateTask,
}) => {
  const { t, statusLabel } = useI18n();
  const [goalFilter, setGoalFilter] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [search, setSearch] = useState('');
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null);

  const cfg = G4_PALETTES[palette];
  const orderedGoals = useMemo(() => orderGoalsTree(goals), [goals]);

  const filteredByCol = useMemo(() => {
    const q = search.trim().toLowerCase();
    const allowedGoalIds = goalFilter ? getGoalSubtreeIds(goals, goalFilter) : null;
    const map: Record<TaskStatus, Task[]> = {
      unassigned: [],
      assigned: [],
      in_progress: [],
      stalled: [],
      completed: [],
    };
    for (const t of tasks) {
      if (allowedGoalIds && !allowedGoalIds.has(t.goal_id)) continue;
      if (agentFilter && (t.assignee || '') !== agentFilter) continue;
      if (q) {
        const hay = `${t.id} ${t.title} ${t.assignee || ''} ${(t.tags || []).join(' ')} ${
          t.goal_title || ''
        } ${t.parent_task || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const bucket = map[t.effective_status] ?? (t.assignee ? map.assigned : map.unassigned);
      bucket.push(t);
    }
    return map;
  }, [tasks, goals, goalFilter, agentFilter, search]);

  const handleDragStart = (e: React.DragEvent, task: Task) => {
    e.dataTransfer.setData('text/plain', task.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDrop = (e: React.DragEvent, col: TaskStatus) => {
    e.preventDefault();
    setDragOverCol(null);
    const taskId = e.dataTransfer.getData('text/plain');
    if (taskId) onDropStatus(taskId, col);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Filter Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-b font-mono-geek text-xs"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex items-center gap-1.5 px-2.5 py-1.5 border"
            style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border }}
          >
            <Search className="w-3.5 h-3.5" style={{ color: cfg.textMuted }} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="bg-transparent outline-none w-44 text-xs"
              style={{ color: cfg.textPrimary }}
            />
          </div>

          <select
            value={goalFilter}
            onChange={(e) => setGoalFilter(e.target.value)}
            className="px-2.5 py-1.5 border outline-none cursor-pointer text-xs"
            style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
          >
            <option value="" className={optionClass(palette)}>{t('allGoals')} ({goals.length})</option>
            {orderedGoals.map((g) => (
              <option key={g.id} value={g.id} className={optionClass(palette)}>
                {formatGoalOptionLabel(g)}
              </option>
            ))}
          </select>

          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="px-2.5 py-1.5 border outline-none cursor-pointer text-xs"
            style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
          >
            <option value="" className={optionClass(palette)}>{t('allAgents')}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id} className={optionClass(palette)}>
                @{a.id} ({a.name})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[11px] hidden lg:inline" style={{ color: cfg.textMuted }}>
            {t('kanbanHint')}
          </span>
          <button
            onClick={() => onOpenCreateTask(goalFilter || undefined)}
            className="inline-flex items-center gap-1 px-3 py-1.5 border text-xs font-bold cursor-pointer transition"
            style={{
              backgroundColor: cfg.accent,
              color: cfg.accentContrast,
              borderColor: cfg.accent,
            }}
          >
            <Plus className="w-3.5 h-3.5" /> {t('newTask')}
          </button>
        </div>
      </div>

      {/* 5 Columns */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden p-4">
        <div className="grid grid-cols-5 gap-3.5 min-w-[1160px] h-full">
          {STATUS_ORDER.map((status, idx) => {
            const colTasks = filteredByCol[status];
            const vis = getStatusVisual(status, palette);
            const isOver = dragOverCol === status;

            return (
              <div
                key={status}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverCol !== status) setDragOverCol(status);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDragOverCol(null);
                  }
                }}
                onDrop={(e) => handleDrop(e, status)}
                data-status-col={status}
                className="flex flex-col border transition-colors min-h-0"
                style={{
                  backgroundColor: isOver ? cfg.accentSoft : cfg.panelBg,
                  borderColor: isOver ? cfg.accent : cfg.border,
                  boxShadow: isOver ? `inset 0 0 0 1px ${cfg.accent}` : undefined,
                }}
              >
                <div
                  className="flex items-center justify-between px-3 py-2.5 border-b font-mono-geek"
                  style={{
                    borderColor: cfg.border,
                    backgroundColor: cfg.panelBgAlt,
                    borderTopWidth: 2,
                    borderTopColor: vis.dot,
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[10px]" style={{ color: cfg.textMuted }}>
                      0{idx + 1}
                    </span>
                    <span
                      className="text-xs font-semibold truncate"
                      style={{ color: cfg.textPrimary }}
                    >
                      {statusLabel(status)}
                    </span>
                    <span
                      className="text-[10px] uppercase hidden xl:inline"
                      style={{ color: vis.badgeText }}
                    >
                      {STATUS_LABELS[status].code}
                    </span>
                  </div>
                  <span
                    className="text-xs font-bold px-1.5 py-0.2 border"
                    style={{
                      borderColor: cfg.border,
                      color: vis.dot,
                      backgroundColor: cfg.rootBg,
                    }}
                  >
                    {String(colTasks.length).padStart(2, '0')}
                  </span>
                </div>

                {status === 'stalled' && (
                  <div
                    className="px-3 py-1.5 border-b font-mono-geek text-[10px] stalled-hatch"
                    style={{
                      borderColor: cfg.border,
                      color: cfg.dangerText,
                    }}
                  >
                    {t('stalledRule')}
                  </div>
                )}

                <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
                  {colTasks.length === 0 ? (
                    <div
                      className="h-20 border border-dashed flex items-center justify-center font-mono-geek text-[11px]"
                      style={{ borderColor: cfg.border, color: cfg.textMuted }}
                    >
                      {t('dropZone')}
                    </div>
                  ) : (
                    colTasks.map((task) => (
                      <TaskCard
                        key={task.id}
                        task={task}
                        agents={agents}
                        palette={palette}
                        onSelect={onSelectTask}
                        onQuickAssign={onQuickAssign}
                        onDragStart={handleDragStart}
                      />
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
