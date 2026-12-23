import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileCode2,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  ListTree,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { AgentConfig, G4Palette, TaskStatus, TreeGraph, TreeNode } from '../types';
import { G4_PALETTES, getAgentColor, getStatusVisual } from '../utils/format';

interface Props {
  tree: TreeGraph;
  agents: AgentConfig[];
  palette: G4Palette;
  onSelectTask: (taskId: string) => void;
  onSelectGoal: (goalId: string) => void;
  onCreateChildGoal: (parentGoalId?: string) => void;
  onCreateChildTask: (goalId?: string, parentTaskId?: string) => void;
}

interface PositionedNode {
  key: string;
  node: TreeNode;
  depth: number;
  x: number;
  y: number;
  parentKey?: string;
  parentKind?: TreeNode['kind'];
  parentX?: number;
  parentY?: number;
  hiddenDescendantCount: number;
}

const NODE_W = 258;
const NODE_H = 74;
const LEVEL_GAP_X = 322;
const LEAF_GAP_Y = 92;

function nodeKey(n: Pick<TreeNode, 'kind' | 'id'>): string {
  return `${n.kind}:${n.id}`;
}

function countDescendants(node: TreeNode): number {
  const ch = node.children || [];
  let sum = ch.length;
  for (const c of ch) sum += countDescendants(c);
  return sum;
}

function collectExpandableKeys(node: TreeNode, acc: string[] = []): string[] {
  if (node.children && node.children.length > 0) {
    if (node.kind !== 'project') acc.push(nodeKey(node));
    for (const c of node.children) collectExpandableKeys(c, acc);
  }
  return acc;
}

export const TreeGraphView: React.FC<Props> = ({
  tree,
  agents,
  palette,
  onSelectTask,
  onSelectGoal,
  onCreateChildGoal,
  onCreateChildTask,
}) => {
  const { t, statusLabel } = useI18n();
  const [mode, setMode] = useState<'svg' | 'outline'>('svg');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  }>({ active: false, startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0 });

  const cfg = G4_PALETTES[palette];

  const toggleCollapse = useCallback((key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const expandAll = useCallback(() => setCollapsed({}), []);

  const collapseAll = useCallback(() => {
    const keys = collectExpandableKeys(tree.root);
    const next: Record<string, boolean> = {};
    for (const k of keys) next[k] = true;
    setCollapsed(next);
  }, [tree]);

  const layout = useMemo(() => {
    const items: PositionedNode[] = [];
    const byKey = new Map<string, PositionedNode>();
    let leafCursor = 0;

    const place = (
      node: TreeNode,
      depth: number,
      parentKey?: string,
      parentKind?: TreeNode['kind'],
      parentX?: number
    ): number => {
      const k = nodeKey(node);
      const x = 40 + depth * LEVEL_GAP_X;
      const allChildren = node.children || [];
      const isCollapsed = Boolean(collapsed[k]);
      const visibleChildren = isCollapsed ? [] : allChildren;
      const hiddenDescendantCount = isCollapsed ? countDescendants(node) : 0;

      if (visibleChildren.length === 0) {
        const y = 40 + leafCursor * LEAF_GAP_Y;
        leafCursor++;
        const item: PositionedNode = {
          key: k,
          node,
          depth,
          x,
          y,
          parentKey,
          parentKind,
          parentX,
          hiddenDescendantCount,
        };
        items.push(item);
        byKey.set(k, item);
        return y;
      }

      const myItem: PositionedNode = {
        key: k,
        node,
        depth,
        x,
        y: 0,
        parentKey,
        parentKind,
        parentX,
        hiddenDescendantCount: 0,
      };
      items.push(myItem);
      byKey.set(k, myItem);

      const childYs: number[] = [];
      for (const ch of visibleChildren) {
        childYs.push(place(ch, depth + 1, k, node.kind, x + NODE_W));
      }

      const midY = (childYs[0] + childYs[childYs.length - 1]) / 2;
      myItem.y = midY;

      for (const ch of visibleChildren) {
        const childItem = byKey.get(nodeKey(ch));
        if (childItem) {
          childItem.parentY = midY + NODE_H / 2;
        }
      }
      return midY;
    };

    place(tree.root, 0);

    let maxX = 880;
    let maxY = 500;
    for (const it of items) {
      if (it.x + NODE_W + 90 > maxX) maxX = it.x + NODE_W + 90;
      if (it.y + NODE_H + 70 > maxY) maxY = it.y + NODE_H + 70;
    }
    return { items, byKey, width: maxX, height: maxY };
  }, [tree, collapsed]);

  // Highlight ancestor + descendant path on hover
  const lineageSet = useMemo(() => {
    if (!hoveredKey) return null;
    const set = new Set<string>([hoveredKey]);
    // Walk up ancestors
    let cur = layout.byKey.get(hoveredKey);
    while (cur?.parentKey) {
      set.add(cur.parentKey);
      cur = layout.byKey.get(cur.parentKey);
    }
    // Walk down visible descendants
    const childrenByParent = new Map<string, string[]>();
    for (const it of layout.items) {
      if (it.parentKey) {
        const list = childrenByParent.get(it.parentKey) || [];
        list.push(it.key);
        childrenByParent.set(it.parentKey, list);
      }
    }
    const q = [hoveredKey];
    while (q.length > 0) {
      const k = q.shift()!;
      for (const ch of childrenByParent.get(k) || []) {
        if (!set.has(ch)) {
          set.add(ch);
          q.push(ch);
        }
      }
    }
    return set;
  }, [hoveredKey, layout]);

  const fitToCanvas = useCallback(() => {
    const el = scrollRef.current;
    if (!el || layout.width <= 0 || layout.height <= 0) {
      setZoom(1);
      return;
    }
    const cw = Math.max(320, el.clientWidth - 24);
    const ch = Math.max(320, el.clientHeight - 24);
    const scale = Math.min(1, cw / layout.width, ch / layout.height);
    setZoom(Math.max(0.5, Number(scale.toFixed(2))));
  }, [layout.width, layout.height]);

  // Drag-to-pan handlers
  const onMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-interactive="true"]')) return;
    const el = scrollRef.current;
    if (!el) return;
    dragState.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!dragState.current.active || !scrollRef.current) return;
    const dx = e.clientX - dragState.current.startX;
    const dy = e.clientY - dragState.current.startY;
    scrollRef.current.scrollLeft = dragState.current.scrollLeft - dx;
    scrollRef.current.scrollTop = dragState.current.scrollTop - dy;
  };

  const endDrag = () => {
    dragState.current.active = false;
  };

  const getGoalAccentColor = (depth: number) => {
    const idx = Math.max(0, depth - 1) % cfg.timelineColors.length;
    return cfg.timelineColors[idx] || cfg.accent;
  };

  const renderOutline = (node: TreeNode, depth = 0): React.ReactNode => {
    const k = nodeKey(node);
    const hasChildren = (node.children?.length || 0) > 0;
    const isCollapsed = Boolean(collapsed[k]);
    const isTask = node.kind === 'task';
    const isGoal = node.kind === 'goal';
    const isOrphan = isGoal && node.id === '_orphan';
    const vis = isTask ? getStatusVisual(node.status as TaskStatus, palette) : null;
    const goalCol = isGoal ? getGoalAccentColor(depth) : cfg.accent;

    return (
      <div key={k}>
        <div
          className="group flex items-center gap-2 py-2 px-3 hover:bg-white/5 border-b text-xs cursor-pointer"
          style={{ paddingLeft: 14 + depth * 26, borderColor: cfg.border }}
          onClick={() => {
            if (isTask) onSelectTask(node.id);
            else if (isGoal && !isOrphan) onSelectGoal(node.id);
            else if (hasChildren) toggleCollapse(k);
          }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapse(k);
              }}
              className="p-0.5 hover:bg-white/10 cursor-pointer"
            >
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5 opacity-70" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 opacity-70" />
              )}
            </button>
          ) : (
            <span className="w-4 text-center opacity-35">├</span>
          )}

          {isTask && vis ? (
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: vis.dot }} />
          ) : (
            <span
              className="text-[10px] font-bold px-1.5 py-0.2 border shrink-0"
              style={{
                borderColor: node.kind === 'project' ? cfg.accent : `${goalCol}88`,
                color: node.kind === 'project' ? cfg.accentText : goalCol,
                backgroundColor: node.kind === 'project' ? cfg.accentSoft : `${goalCol}12`,
              }}
            >
              {node.kind === 'project' ? 'ROOT' : `G·L${depth}`}
            </span>
          )}

          {isTask && depth >= 3 && (
            <span
              className="text-[9.5px] px-1 border shrink-0"
              style={{ borderColor: cfg.border, color: cfg.textMuted }}
            >
              {t('subtaskLabel')}
            </span>
          )}

          <span className="font-mono-geek opacity-70 shrink-0">{node.id}</span>
          <span className="font-sans-geek font-medium truncate flex-1" style={{ color: cfg.textPrimary }}>
            {node.title}
          </span>

          {/* Inline quick branch actions */}
          <div
            className="flex items-center gap-1 opacity-70 group-hover:opacity-100 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {(node.kind === 'project' || (isGoal && !isOrphan)) && (
              <button
                type="button"
                onClick={() => onCreateChildGoal(isGoal ? node.id : undefined)}
                title={t('branchGoalTip')}
                className="px-1.5 py-0.5 border text-[10px] font-semibold hover:bg-white/10 cursor-pointer"
                style={{ borderColor: `${cfg.accent}66`, color: cfg.accentText }}
              >
                +G
              </button>
            )}
            {isGoal && !isOrphan && (
              <button
                type="button"
                onClick={() => onCreateChildTask(node.id)}
                title={t('branchTaskTip')}
                className="px-1.5 py-0.5 border text-[10px] font-semibold hover:bg-white/10 cursor-pointer"
                style={{ borderColor: cfg.borderStrong, color: cfg.textSecondary }}
              >
                +T
              </button>
            )}
            {isTask && (
              <button
                type="button"
                onClick={() => onCreateChildTask(node.goal_id, node.id)}
                title={t('branchSubTaskTip')}
                className="px-1.5 py-0.5 border text-[10px] font-semibold hover:bg-white/10 cursor-pointer"
                style={{ borderColor: cfg.borderStrong, color: cfg.textSecondary }}
              >
                +T
              </button>
            )}
          </div>

          {isTask && vis && (
            <>
              {node.is_auto_stalled && (
                <span className="inline-flex items-center gap-1 text-[10px]" style={{ color: '#fb7185' }}>
                  <AlertTriangle className="w-3 h-3" /> {Math.round(node.stalled_hours || 0)}h
                </span>
              )}
              <span
                className="text-[10px] px-1.5 py-0.2 border"
                style={{
                  backgroundColor: vis.badgeBg,
                  color: vis.badgeText,
                  borderColor: vis.badgeBorder,
                }}
              >
                {statusLabel(node.status as TaskStatus)}
              </span>
              {node.assignee && (
                <span style={{ color: getAgentColor(node.assignee, agents, palette) }}>
                  @{node.assignee}
                </span>
              )}
              {(node.code_files_count || 0) > 0 && (
                <span className="inline-flex items-center gap-0.5 opacity-60">
                  <FileCode2 className="w-3 h-3" /> {node.code_files_count}
                </span>
              )}
              {(node.git_commits_count || 0) > 0 && (
                <span className="inline-flex items-center gap-0.5 opacity-60">
                  <GitCommitHorizontal className="w-3 h-3" /> {node.git_commits_count}
                </span>
              )}
            </>
          )}

          {(node.progress || node.subtask_progress) && (() => {
            const prog = node.progress || node.subtask_progress!;
            return (
              <div className="flex items-center gap-2 shrink-0">
                <div
                  className="w-20 h-1.5 border overflow-hidden"
                  style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
                >
                  <div
                    className="h-full"
                    style={{
                      width: `${Math.min(100, prog.percent)}%`,
                      backgroundColor: prog.percent >= 100 ? cfg.success : cfg.accent,
                    }}
                  />
                </div>
                <span className="w-16 text-right" style={{ color: cfg.textMuted }}>
                  {prog.completed}/{prog.total} ({Math.round(prog.percent)}%)
                </span>
              </div>
            );
          })()}
        </div>
        {hasChildren && !isCollapsed && node.children!.map((c) => renderOutline(c, depth + 1))}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full font-mono-geek">
      {/* Header Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-b text-xs"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
      >
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-semibold" style={{ color: cfg.textPrimary }}>
            {t('treeHeader')}
          </span>
          <div className="hidden md:flex items-center gap-2 text-[10.5px]" style={{ color: cfg.textMuted }}>
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-0.5 inline-block" style={{ backgroundColor: cfg.accent }} />
              G→G
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                className="w-3 h-0.5 inline-block border-t border-dashed"
                style={{ borderColor: cfg.info }}
              />
              T→T
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Expand / Collapse All */}
          <div
            className="inline-flex items-center border"
            style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
          >
            <button
              onClick={expandAll}
              className="inline-flex items-center gap-1 px-2 py-1 hover:bg-white/10 cursor-pointer text-[11px]"
              style={{ color: cfg.textSecondary }}
              title={t('expandAll')}
            >
              <ChevronsUpDown className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={collapseAll}
              className="inline-flex items-center gap-1 px-2 py-1 border-l hover:bg-white/10 cursor-pointer text-[11px]"
              style={{ borderColor: cfg.border, color: cfg.textSecondary }}
              title={t('collapseAll')}
            >
              <ChevronsDownUp className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Zoom Controls (SVG Mode) */}
          {mode === 'svg' && (
            <div
              className="inline-flex items-center border"
              style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
            >
              <button
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
                className="p-1.5 hover:bg-white/10 cursor-pointer"
                title={t('zoomOut')}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setZoom(1)}
                className="px-2 py-1 text-[11px] border-x hover:bg-white/10 cursor-pointer"
                style={{ borderColor: cfg.border, color: cfg.textSecondary }}
                title={t('resetZoom')}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
                className="p-1.5 hover:bg-white/10 cursor-pointer"
                title={t('zoomIn')}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={fitToCanvas}
                className="p-1.5 border-l hover:bg-white/10 cursor-pointer"
                style={{ borderColor: cfg.border }}
                title={t('fitCanvas')}
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Mode Toggle */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => setMode('svg')}
              className="inline-flex items-center gap-1 px-2.5 py-1 border cursor-pointer"
              style={{
                backgroundColor: mode === 'svg' ? cfg.textPrimary : cfg.rootBg,
                borderColor: mode === 'svg' ? cfg.textPrimary : cfg.border,
                color: mode === 'svg' ? cfg.rootBg : cfg.textMuted,
                fontWeight: mode === 'svg' ? 700 : 400,
              }}
            >
              <FolderTree className="w-3.5 h-3.5" /> {t('treeGraph')}
            </button>
            <button
              onClick={() => setMode('outline')}
              className="inline-flex items-center gap-1 px-2.5 py-1 border cursor-pointer"
              style={{
                backgroundColor: mode === 'outline' ? cfg.textPrimary : cfg.rootBg,
                borderColor: mode === 'outline' ? cfg.textPrimary : cfg.border,
                color: mode === 'outline' ? cfg.rootBg : cfg.textMuted,
                fontWeight: mode === 'outline' ? 700 : 400,
              }}
            >
              <ListTree className="w-3.5 h-3.5" /> {t('treeOutline')}
            </button>
          </div>

          {/* Quick Create Goal / Task */}
          <button
            onClick={() => onCreateChildGoal(undefined)}
            className="inline-flex items-center gap-1 px-2.5 py-1 border font-semibold cursor-pointer"
            style={{
              backgroundColor: cfg.accent,
              color: cfg.accentContrast,
              borderColor: cfg.accent,
            }}
          >
            <GitBranch className="w-3.5 h-3.5" /> {t('newGoalBtn')}
          </button>
        </div>
      </div>

      {mode === 'outline' ? (
        <div className="flex-1 overflow-auto p-5 max-w-5xl w-full mx-auto">
          <div className="border" style={{ borderColor: cfg.border, backgroundColor: cfg.panelBg }}>
            {renderOutline(tree.root, 0)}
          </div>
        </div>
      ) : (
        <div
          ref={scrollRef}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={endDrag}
          onMouseLeave={endDrag}
          className={`flex-1 overflow-auto relative cursor-grab active:cursor-grabbing select-none ${
            cfg.isLight ? 'dot-matrix-light' : 'dot-matrix-bg'
          }`}
        >
          <div
            className="relative origin-top-left transition-transform duration-150"
            style={{
              width: layout.width,
              height: layout.height,
              transform: `scale(${zoom})`,
            }}
          >
            <svg
              width={layout.width}
              height={layout.height}
              className="absolute inset-0 pointer-events-none"
            >
              {layout.items.map((item) => {
                if (item.parentX === undefined || item.parentY === undefined) return null;
                const x1 = item.parentX;
                const y1 = item.parentY;
                const x2 = item.x;
                const y2 = item.y + NODE_H / 2;
                const dx = (x2 - x1) * 0.54;
                const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                const isSubtaskEdge = item.parentKind === 'task' && item.node.kind === 'task';
                const isGoalEdge = item.node.kind === 'goal';
                const stroke =
                  item.node.kind === 'task'
                    ? getStatusVisual(item.node.status as TaskStatus, palette).rail
                    : getGoalAccentColor(item.depth);

                const isHighlighted =
                  !lineageSet || (lineageSet.has(item.key) && (!item.parentKey || lineageSet.has(item.parentKey)));

                return (
                  <path
                    key={`e-${item.key}`}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isGoalEdge ? 2.2 : isSubtaskEdge ? 1.8 : 2}
                    strokeDasharray={isSubtaskEdge ? '5 4' : undefined}
                    strokeOpacity={isHighlighted ? 0.85 : 0.16}
                    strokeLinecap="round"
                    className="transition-opacity duration-200"
                  />
                );
              })}
            </svg>

            {layout.items.map((item) => {
              const { node } = item;
              const isTask = node.kind === 'task';
              const isGoal = node.kind === 'goal';
              const isProject = node.kind === 'project';
              const isOrphan = isGoal && node.id === '_orphan';
              const vis = isTask ? getStatusVisual(node.status as TaskStatus, palette) : null;
              const goalCol = isGoal ? getGoalAccentColor(item.depth) : cfg.accent;
              const hasChildren = (node.children?.length || 0) > 0;
              const isCollapsed = Boolean(collapsed[item.key]);
              const isHighlighted = !lineageSet || lineageSet.has(item.key);
              const isHovered = hoveredKey === item.key;

              const progressObj = node.progress || node.subtask_progress;

              return (
                <div
                  key={`n-${item.key}`}
                  data-interactive="true"
                  onMouseEnter={() => setHoveredKey(item.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => {
                    if (isTask) onSelectTask(node.id);
                    else if (isGoal && !isOrphan) onSelectGoal(node.id);
                  }}
                  className={`group absolute border px-3 py-2 flex flex-col justify-between transition-all ${
                    isTask || (isGoal && !isOrphan) ? 'cursor-pointer' : ''
                  }`}
                  style={{
                    left: item.x,
                    top: item.y,
                    width: NODE_W,
                    height: NODE_H,
                    opacity: isHighlighted ? 1 : 0.28,
                    backgroundColor: isProject
                      ? cfg.panelBgAlt
                      : isHovered
                      ? cfg.cardHoverBg
                      : cfg.cardBg,
                    borderColor: isHovered
                      ? isTask && vis
                        ? vis.dot
                        : goalCol
                      : isProject
                      ? cfg.accent
                      : cfg.borderStrong,
                    borderLeftWidth: 3,
                    borderLeftColor: isTask && vis ? vis.dot : isProject ? cfg.accent : goalCol,
                    boxShadow: isHovered
                      ? cfg.isLight
                        ? '0 6px 18px rgba(17,17,20,0.12)'
                        : '0 6px 22px rgba(0,0,0,0.45)'
                      : undefined,
                  }}
                >
                  {/* Row 1: ID + Depth/Kind + Quick Branch Buttons */}
                  <div className="flex items-center justify-between gap-1.5 text-[10px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="font-bold truncate"
                        style={{
                          color: isProject
                            ? cfg.accentText
                            : isGoal
                            ? goalCol
                            : cfg.textSecondary,
                        }}
                      >
                        {isProject ? 'ROOT::PROJECT' : node.id}
                      </span>
                      {isGoal && !isOrphan && (
                        <span
                          className="px-1 border text-[9px]"
                          style={{
                            borderColor: `${goalCol}66`,
                            color: goalCol,
                            backgroundColor: `${goalCol}12`,
                          }}
                        >
                          L{item.depth}
                        </span>
                      )}
                      {isTask && item.parentKind === 'task' && (
                        <span
                          className="px-1 border text-[9px]"
                          style={{ borderColor: cfg.border, color: cfg.textMuted }}
                        >
                          SUB
                        </span>
                      )}
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {(isProject || (isGoal && !isOrphan)) && (
                        <button
                          type="button"
                          onClick={() => onCreateChildGoal(isGoal ? node.id : undefined)}
                          title={t('branchGoalTip')}
                          className="px-1 py-0.2 border text-[9.5px] font-bold hover:brightness-125 cursor-pointer"
                          style={{
                            borderColor: `${cfg.accent}66`,
                            backgroundColor: cfg.accentSoft,
                            color: cfg.accentText,
                          }}
                        >
                          +G
                        </button>
                      )}
                      {isGoal && !isOrphan && (
                        <button
                          type="button"
                          onClick={() => onCreateChildTask(node.id)}
                          title={t('branchTaskTip')}
                          className="px-1 py-0.2 border text-[9.5px] font-bold hover:bg-white/10 cursor-pointer"
                          style={{ borderColor: cfg.borderStrong, color: cfg.textPrimary }}
                        >
                          +T
                        </button>
                      )}
                      {isTask && (
                        <button
                          type="button"
                          onClick={() => onCreateChildTask(node.goal_id, node.id)}
                          title={t('branchSubTaskTip')}
                          className="px-1 py-0.2 border text-[9.5px] font-bold hover:bg-white/10 cursor-pointer"
                          style={{ borderColor: cfg.borderStrong, color: cfg.textPrimary }}
                        >
                          +T
                        </button>
                      )}
                      {isTask && vis ? (
                        <span
                          className="px-1 border text-[9px]"
                          style={{
                            backgroundColor: vis.badgeBg,
                            color: vis.badgeText,
                            borderColor: vis.badgeBorder,
                          }}
                        >
                          {statusLabel(node.status as TaskStatus)}
                        </span>
                      ) : (
                        node.progress && (
                          <span
                            className="font-bold"
                            style={{
                              color: node.progress.percent >= 100 ? cfg.success : goalCol,
                            }}
                          >
                            {Math.round(node.progress.percent)}%
                          </span>
                        )
                      )}
                    </div>
                  </div>

                  {/* Row 2: Title */}
                  <div
                    className="text-xs font-medium truncate font-sans-geek"
                    style={{ color: cfg.textPrimary }}
                    title={node.title}
                  >
                    {node.title}
                  </div>

                  {/* Row 3: Progress Bar or Assignee/Subtask Footer */}
                  {progressObj ? (
                    <div className="flex items-center gap-2">
                      <div
                        className="h-1 flex-1 overflow-hidden"
                        style={{ backgroundColor: cfg.rootBg }}
                      >
                        <div
                          className="h-full"
                          style={{
                            width: `${Math.min(100, progressObj.percent)}%`,
                            backgroundColor:
                              progressObj.percent >= 100
                                ? cfg.success
                                : isTask && vis
                                ? vis.dot
                                : goalCol,
                          }}
                        />
                      </div>
                      <span className="text-[9.5px] shrink-0" style={{ color: cfg.textMuted }}>
                        {progressObj.completed}/{progressObj.total}
                      </span>
                    </div>
                  ) : (
                    <div
                      className="flex items-center justify-between text-[10px]"
                      style={{ color: cfg.textMuted }}
                    >
                      <span
                        className="truncate"
                        style={{
                          color: node.assignee
                            ? getAgentColor(node.assignee, agents, palette)
                            : cfg.textMuted,
                        }}
                      >
                        {node.assignee ? `@${node.assignee}` : '@unassigned'}
                      </span>
                      {node.is_auto_stalled && (
                        <span style={{ color: '#fb7185' }}>
                          HALT {Math.round(node.stalled_hours || 0)}h
                        </span>
                      )}
                    </div>
                  )}

                  {/* Right-edge Collapse / Expand Toggle Button */}
                  {hasChildren && !isProject && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCollapse(item.key);
                      }}
                      title={isCollapsed ? t('expandAll') : t('collapseAll')}
                      className="absolute -right-3 top-1/2 -translate-y-1/2 min-w-[22px] h-[22px] px-1 border flex items-center justify-center text-[10px] font-bold cursor-pointer z-10"
                      style={{
                        backgroundColor: isCollapsed ? cfg.accent : cfg.panelBgAlt,
                        color: isCollapsed ? cfg.accentContrast : cfg.textPrimary,
                        borderColor: isCollapsed ? cfg.accent : cfg.borderStrong,
                      }}
                    >
                      {isCollapsed ? `+${item.hiddenDescendantCount}` : '−'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
