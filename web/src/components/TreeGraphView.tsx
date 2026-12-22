import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FolderTree,
  GitCommitHorizontal,
  ListTree,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { AgentConfig, G4Palette, TaskStatus, TreeGraph, TreeNode } from '../types';
import { G4_PALETTES, getAgentColor, getStatusVisual } from '../utils/format';

interface Props {
  tree: TreeGraph;
  agents: AgentConfig[];
  palette: G4Palette;
  onSelectTask: (taskId: string) => void;
}

interface PositionedNode {
  node: TreeNode;
  x: number;
  y: number;
  parentX?: number;
  parentY?: number;
}

const NODE_W = 244;
const NODE_H = 66;
const LEVEL_GAP_X = 300;
const LEAF_GAP_Y = 82;

export const TreeGraphView: React.FC<Props> = ({ tree, agents, palette, onSelectTask }) => {
  const { t, statusLabel } = useI18n();
  const [mode, setMode] = useState<'svg' | 'outline'>('svg');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const cfg = G4_PALETTES[palette];

  const layout = useMemo(() => {
    const items: PositionedNode[] = [];
    let leafCursor = 0;

    const place = (
      node: TreeNode,
      depth: number,
      parentX?: number,
      parentY?: number
    ): number => {
      const x = 36 + depth * LEVEL_GAP_X;
      const children = node.children || [];
      if (children.length === 0) {
        const y = 36 + leafCursor * LEAF_GAP_Y;
        leafCursor++;
        items.push({ node, x, y, parentX, parentY });
        return y;
      }

      const childYs: number[] = [];
      const myIndex = items.length;
      items.push({ node, x, y: 0, parentX, parentY });

      for (const ch of children) {
        childYs.push(place(ch, depth + 1, x + NODE_W, 0));
      }
      const midY = (childYs[0] + childYs[childYs.length - 1]) / 2;
      items[myIndex].y = midY;

      for (const item of items) {
        if (item.parentX === x + NODE_W && item.parentY === 0) {
          if (children.some((c) => c.id === item.node.id)) {
            item.parentY = midY + NODE_H / 2;
          }
        }
      }
      return midY;
    };

    place(tree.root, 0);

    let maxX = 820;
    let maxY = 480;
    for (const it of items) {
      if (it.x + NODE_W + 60 > maxX) maxX = it.x + NODE_W + 60;
      if (it.y + NODE_H + 60 > maxY) maxY = it.y + NODE_H + 60;
    }
    return { items, width: maxX, height: maxY };
  }, [tree]);

  const toggleCollapse = (id: string) =>
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));

  const renderOutline = (node: TreeNode, depth = 0): React.ReactNode => {
    const hasChildren = (node.children?.length || 0) > 0;
    const isCollapsed = collapsed[node.id];
    const vis =
      node.kind === 'task'
        ? getStatusVisual(node.status as TaskStatus, palette)
        : null;

    return (
      <div key={`${node.kind}-${node.id}`}>
        <div
          className="flex items-center gap-2 py-2 px-3 hover:bg-white/5 border-b text-xs cursor-pointer"
          style={{ paddingLeft: 14 + depth * 26, borderColor: cfg.border }}
          onClick={() => {
            if (node.kind === 'task') onSelectTask(node.id);
            else if (hasChildren) toggleCollapse(node.id);
          }}
        >
          {hasChildren ? (
            isCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 opacity-60" />
            )
          ) : (
            <span className="w-3.5 text-center opacity-35">├</span>
          )}

          {node.kind === 'task' && vis ? (
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: vis.dot }} />
          ) : (
            <span
              className="text-[10px] font-bold px-1.5 py-0.2 border"
              style={{
                borderColor: node.kind === 'project' ? cfg.accent : cfg.borderStrong,
                color: node.kind === 'project' ? cfg.accentText : cfg.textSecondary,
              }}
            >
              {node.kind === 'project' ? 'ROOT' : 'GOAL'}
            </span>
          )}

          <span className="font-mono-geek opacity-65 shrink-0">{node.id}</span>
          <span className="font-sans-geek font-medium truncate flex-1" style={{ color: cfg.textPrimary }}>
            {node.title}
          </span>

          {node.kind === 'task' && vis && (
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

          {node.progress && (
            <div className="flex items-center gap-2 shrink-0">
              <div
                className="w-20 h-1.5 border overflow-hidden"
                style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
              >
                <div
                  className="h-full"
                  style={{
                    width: `${Math.min(100, node.progress.percent)}%`,
                    backgroundColor: node.progress.percent >= 100 ? cfg.success : cfg.accent,
                  }}
                />
              </div>
              <span className="w-16 text-right" style={{ color: cfg.textMuted }}>
                {node.progress.completed}/{node.progress.total} ({Math.round(node.progress.percent)}%)
              </span>
            </div>
          )}
        </div>
        {hasChildren && !isCollapsed && node.children!.map((c) => renderOutline(c, depth + 1))}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full font-mono-geek">
      <div
        className="flex items-center justify-between px-5 py-2.5 border-b text-xs"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
      >
        <span className="font-semibold" style={{ color: cfg.textPrimary }}>
          {t('treeHeader')}
        </span>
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
      </div>

      {mode === 'outline' ? (
        <div className="flex-1 overflow-auto p-5 max-w-5xl w-full mx-auto">
          <div className="border" style={{ borderColor: cfg.border, backgroundColor: cfg.panelBg }}>
            {renderOutline(tree.root, 0)}
          </div>
        </div>
      ) : (
        <div
          className={`flex-1 overflow-auto relative ${
            cfg.isLight ? 'dot-matrix-light' : 'dot-matrix-bg'
          }`}
        >
          <div className="relative" style={{ width: layout.width, height: layout.height }}>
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
                const dx = (x2 - x1) * 0.55;
                // Smooth horizontal-tangent cubic Bezier curves!
                const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                const stroke =
                  item.node.kind === 'task'
                    ? getStatusVisual(item.node.status as TaskStatus, palette).rail
                    : cfg.accent;
                return (
                  <path
                    key={`e-${item.node.kind}-${item.node.id}`}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={2}
                    strokeOpacity={0.72}
                    strokeLinecap="round"
                  />
                );
              })}
            </svg>

            {layout.items.map((item) => {
              const { node } = item;
              const isTask = node.kind === 'task';
              const vis = isTask
                ? getStatusVisual(node.status as TaskStatus, palette)
                : null;

              return (
                <div
                  key={`n-${node.kind}-${node.id}`}
                  onClick={() => isTask && onSelectTask(node.id)}
                  className={`absolute border px-3 py-2 flex flex-col justify-between transition ${
                    isTask ? 'cursor-pointer hover:brightness-110' : ''
                  }`}
                  style={{
                    left: item.x,
                    top: item.y,
                    width: NODE_W,
                    height: NODE_H,
                    backgroundColor:
                      node.kind === 'project' ? cfg.panelBgAlt : cfg.cardBg,
                    borderColor:
                      node.kind === 'project' ? cfg.accent : cfg.borderStrong,
                    borderLeftWidth: isTask && vis ? 3 : 1,
                    borderLeftColor:
                      isTask && vis
                        ? vis.dot
                        : node.kind === 'project'
                        ? cfg.accent
                        : cfg.borderStrong,
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span
                      style={{
                        color: node.kind === 'project' ? cfg.accentText : cfg.textMuted,
                      }}
                    >
                      {node.kind === 'project' ? 'ROOT::PROJECT' : node.id}
                    </span>
                    {isTask && vis ? (
                      <span
                        className="px-1.5 border text-[9.5px]"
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
                            color: node.progress.percent >= 100 ? cfg.success : cfg.accentText,
                          }}
                        >
                          {Math.round(node.progress.percent)}%
                        </span>
                      )
                    )}
                  </div>

                  <div
                    className="text-xs font-medium truncate font-sans-geek"
                    style={{ color: cfg.textPrimary }}
                    title={node.title}
                  >
                    {node.title}
                  </div>

                  {node.progress ? (
                    <div
                      className="h-1 w-full overflow-hidden"
                      style={{ backgroundColor: cfg.rootBg }}
                    >
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.min(100, node.progress.percent)}%`,
                          backgroundColor:
                            node.progress.percent >= 100 ? cfg.success : cfg.accent,
                        }}
                      />
                    </div>
                  ) : (
                    <div
                      className="flex items-center justify-between text-[10px]"
                      style={{ color: cfg.textMuted }}
                    >
                      <span className="truncate">
                        {node.assignee ? `@${node.assignee}` : '@unassigned'}
                      </span>
                      {node.is_auto_stalled && (
                        <span style={{ color: '#fb7185' }}>
                          HALT {Math.round(node.stalled_hours || 0)}h
                        </span>
                      )}
                    </div>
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
