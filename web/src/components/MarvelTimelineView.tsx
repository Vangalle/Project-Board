import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GripHorizontal,
  Maximize2,
  Plus,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useI18n, type I18nKey } from '../i18n';
import type { AgentConfig, G4Palette, TimelineGraph, TimelineNode } from '../types';
import { G4_PALETTES, getAgentColor, getStatusVisual } from '../utils/format';

interface Props {
  timeline: TimelineGraph;
  agents: AgentConfig[];
  palette: G4Palette;
  onSelectTask: (taskId: string) => void;
  onSelectGoal: (goalId: string) => void;
  onCreateGoal: (parentGoalId?: string) => void;
  onCreateTask: (goalId: string) => void;
}

interface RippleBurst {
  id: string;
  x: number;
  y: number;
  color: string;
}

interface SpringBody {
  dx: number;
  dy: number;
  vx: number;
  vy: number;
}

const STEP_GAP = 340;
const PAD_LEFT = 210;
const LANE_BAND = 212;
const CARD_W = 248;
const CARD_H = 148;
const STEM_LEN = 26;

// Steel-cable tension physics constants (high stiffness, taut metallic recoil, coupled neighbors)
const MAX_PULL_X = 96;
const MAX_PULL_Y = 78;
const K_ANCHOR = 460; // Taut steel anchor spring stiffness
const K_COUPLE = 62;  // Cable tension transmitted to directly connected neighbor nodes
const DAMPING = 13.8; // Crisp underdamped metallic twang (~2.5 taut rebounds, settles in ~0.55s)

function steelPullCurve(raw: number, limit: number): number {
  // Progressive resistance like stretching a taut steel wire
  return Math.tanh(raw / (limit * 1.15)) * limit;
}

const ROLE_KEYS: Record<TimelineNode['topology_role'], I18nKey> = {
  origin: 'role_origin',
  continuation: 'role_continuation',
  fork: 'role_fork',
  merge: 'role_merge',
};

export const MarvelTimelineView: React.FC<Props> = ({
  timeline,
  agents,
  palette,
  onSelectTask,
  onSelectGoal,
  onCreateGoal,
  onCreateTask,
}) => {
  const { t } = useI18n();
  const cfg = G4_PALETTES[palette];
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusedBranch, setFocusedBranch] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [ripples, setRipples] = useState<RippleBurst[]>([]);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  // Render snapshot of spring physics positions (only updates while dragging or vibrating -> 0% idle CPU)
  const [springState, setSpringState] = useState<Record<string, SpringBody>>({});

  const scrollRef = useRef<HTMLDivElement>(null);
  const bodiesRef = useRef<Map<string, SpringBody>>(new Map());
  const simRafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);
  const suppressClickRef = useRef<boolean>(false);

  const panState = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
  });

  const dragTargetRef = useRef<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    targetDx: number;
    targetDy: number;
    moved: boolean;
  } | null>(null);

  const branchColorMap = useMemo(() => {
    const m = new Map<string, string>();
    timeline.branches.forEach((b, idx) => {
      m.set(b.name, cfg.timelineColors[idx % cfg.timelineColors.length]);
    });
    return m;
  }, [timeline.branches, cfg.timelineColors]);

  // Adjacency list for transmitting real steel-cable tension to connected neighbors
  const adjacency = useMemo(() => {
    const adj = new Map<string, string[]>();
    for (const n of timeline.nodes) adj.set(n.id, []);
    for (const e of timeline.edges) {
      adj.get(e.from_goal_id)?.push(e.to_goal_id);
      adj.get(e.to_goal_id)?.push(e.from_goal_id);
    }
    return adj;
  }, [timeline.nodes, timeline.edges]);

  // Canonical layout coordinates
  const layout = useMemo(() => {
    const pos = new Map<string, { x: number; y: number; cardAbove: boolean }>();
    const slotUsed = new Map<string, number>();

    const maxLane = Math.max(...timeline.branches.map((b) => b.lane_index), 0);
    const upperTiers = Math.ceil(maxLane / 2);
    const lowerTiers = Math.floor(maxLane / 2);
    const topPad = 48 + CARD_H + STEM_LEN + 18;
    const mainY = topPad + upperTiers * LANE_BAND;

    const getLaneY = (laneIdx: number): number => {
      if (laneIdx === 0) return mainY;
      if (laneIdx % 2 === 1) {
        const tier = (laneIdx + 1) / 2;
        return mainY - tier * LANE_BAND;
      }
      const tier = laneIdx / 2;
      return mainY + tier * LANE_BAND;
    };

    const lane1Steps = new Set<number>();
    for (const n of timeline.nodes) {
      if (n.lane_index === 1) lane1Steps.add(n.step);
    }

    for (const node of timeline.nodes) {
      const key = `${node.step}:${node.lane_index}`;
      const dup = slotUsed.get(key) || 0;
      slotUsed.set(key, dup + 1);

      const x = PAD_LEFT + node.step * STEP_GAP + dup * 86;
      const y = getLaneY(node.lane_index);
      const cardAbove =
        node.lane_index === 0
          ? !lane1Steps.has(node.step)
          : node.lane_index % 2 === 1;

      pos.set(node.id, { x, y, cardAbove });
    }

    const totalSteps = Math.max(timeline.max_step + 1, 3);
    const deepestY = mainY + lowerTiers * LANE_BAND;
    const bottomExtra = lowerTiers > 0 || lane1Steps.size > 0 ? STEM_LEN + CARD_H + 54 : 110;

    return {
      pos,
      mainY,
      getLaneY,
      totalSteps,
      width: PAD_LEFT + (totalSteps - 1) * STEP_GAP + CARD_W / 2 + 120,
      height: deepestY + bottomExtra,
    };
  }, [timeline]);

  // Keep spring bodies initialized for current nodes
  useEffect(() => {
    const map = bodiesRef.current;
    const valid = new Set(timeline.nodes.map((n) => n.id));
    for (const id of Array.from(map.keys())) {
      if (!valid.has(id)) map.delete(id);
    }
    for (const n of timeline.nodes) {
      if (!map.has(n.id)) {
        map.set(n.id, { dx: 0, dy: 0, vx: 0, vy: 0 });
      }
    }
  }, [timeline.nodes]);

  // Coupled steel-cable spring physics solver (auto-stops when settled -> 0% idle CPU)
  const ensureSimRunning = useCallback(() => {
    if (simRafRef.current !== null) return;
    lastFrameRef.current = performance.now();

    const stepLoop = (now: number) => {
      const rawDt = Math.min(0.032, Math.max(0.001, (now - lastFrameRef.current) / 1000));
      lastFrameRef.current = now;

      const bodies = bodiesRef.current;
      const dragged = dragTargetRef.current;
      const subSteps = 2;
      const dt = rawDt / subSteps;

      for (let s = 0; s < subSteps; s++) {
        // Compute accelerations from anchor spring + cable coupling to neighbors
        const forces = new Map<string, { ax: number; ay: number }>();

        bodies.forEach((b, id) => {
          if (dragged && dragged.nodeId === id && dragged.moved) {
            return;
          }
          let fx = -K_ANCHOR * b.dx - DAMPING * b.vx;
          let fy = -K_ANCHOR * b.dy - DAMPING * b.vy;

          const neighbors = adjacency.get(id) || [];
          for (const nid of neighbors) {
            const nb = bodies.get(nid);
            if (!nb) continue;
            fx += K_COUPLE * (nb.dx - b.dx);
            fy += K_COUPLE * (nb.dy - b.dy);
          }
          forces.set(id, { ax: fx, ay: fy });
        });

        // Integrate velocities & positions (semi-implicit Euler — rock-solid for stiff steel springs)
        bodies.forEach((b, id) => {
          if (dragged && dragged.nodeId === id && dragged.moved) {
            // Pull tautly toward cursor target with tight tracking so release carries crisp momentum
            const prevDx = b.dx;
            const prevDy = b.dy;
            const alpha = Math.min(1, dt * 36);
            b.dx += (dragged.targetDx - b.dx) * alpha;
            b.dy += (dragged.targetDy - b.dy) * alpha;
            b.vx = (b.dx - prevDx) / dt;
            b.vy = (b.dy - prevDy) / dt;
            return;
          }
          const f = forces.get(id);
          if (!f) return;
          b.vx += f.ax * dt;
          b.vy += f.ay * dt;
          b.dx += b.vx * dt;
          b.dy += b.vy * dt;
        });
      }

      // Check if everything has settled back to rest
      let maxEnergy = 0;
      const nextSnap: Record<string, SpringBody> = {};
      bodies.forEach((b, id) => {
        const energy = Math.abs(b.dx) + Math.abs(b.dy) + (Math.abs(b.vx) + Math.abs(b.vy)) * 0.03;
        if (energy > maxEnergy) maxEnergy = energy;
        if (Math.abs(b.dx) > 0.04 || Math.abs(b.dy) > 0.04 || Math.abs(b.vx) > 0.4 || Math.abs(b.vy) > 0.4) {
          nextSnap[id] = { dx: b.dx, dy: b.dy, vx: b.vx, vy: b.vy };
        }
      });

      if (!dragged && maxEnergy < 0.08) {
        bodies.forEach((b) => {
          b.dx = 0;
          b.dy = 0;
          b.vx = 0;
          b.vy = 0;
        });
        setSpringState({});
        simRafRef.current = null;
        return;
      }

      setSpringState(nextSnap);
      simRafRef.current = window.requestAnimationFrame(stepLoop);
    };

    simRafRef.current = window.requestAnimationFrame(stepLoop);
  }, [adjacency]);

  useEffect(() => {
    return () => {
      if (simRafRef.current !== null) {
        window.cancelAnimationFrame(simRafRef.current);
        simRafRef.current = null;
      }
    };
  }, []);

  // Effective live coordinates + tension magnitude [0..1]
  const livePos = useMemo(() => {
    const m = new Map<
      string,
      {
        x: number;
        y: number;
        baseX: number;
        baseY: number;
        cardAbove: boolean;
        tension: number;
        speed: number;
      }
    >();
    layout.pos.forEach((p, id) => {
      const b = springState[id];
      const dx = b?.dx || 0;
      const dy = b?.dy || 0;
      const dist = Math.hypot(dx, dy);
      const speed = b ? Math.hypot(b.vx, b.vy) : 0;
      m.set(id, {
        x: p.x + dx,
        y: p.y + dy,
        baseX: p.x,
        baseY: p.y,
        cardAbove: p.cardAbove,
        tension: Math.min(1, dist / 65),
        speed,
      });
    });
    return m;
  }, [layout.pos, springState]);

  const spawnRipple = useCallback((x: number, y: number, color: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setRipples((prev) => [...prev, { id, x, y, color }].slice(-6));
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 650);
  }, []);

  const fitToCanvas = useCallback(() => {
    const el = scrollRef.current;
    if (!el || layout.width <= 0 || layout.height <= 0) {
      setZoom(1);
      return;
    }
    const cw = Math.max(320, el.clientWidth - 20);
    const ch = Math.max(320, el.clientHeight - 20);
    const scale = Math.min(1, cw / layout.width, ch / layout.height);
    setZoom(Math.max(0.55, Number(scale.toFixed(2))));
  }, [layout.width, layout.height]);

  useEffect(() => {
    const id = window.requestAnimationFrame(() => fitToCanvas());
    return () => window.cancelAnimationFrame(id);
  }, [fitToCanvas, timeline.nodes.length, timeline.branches.length]);

  // Window pointer tracking while pulling a steel-tension node
  useEffect(() => {
    if (!draggingNodeId) return;

    const onWindowMove = (e: MouseEvent) => {
      const dtgt = dragTargetRef.current;
      if (!dtgt) return;
      const rawX = e.clientX - dtgt.startClientX;
      const rawY = e.clientY - dtgt.startClientY;
      if (!dtgt.moved && Math.abs(rawX) < 4 && Math.abs(rawY) < 4) return;
      dtgt.moved = true;
      dtgt.targetDx = steelPullCurve(rawX / zoom, MAX_PULL_X);
      dtgt.targetDy = steelPullCurve(rawY / zoom, MAX_PULL_Y);
      ensureSimRunning();
    };

    const onWindowUp = () => {
      const dtgt = dragTargetRef.current;
      const wasMoved = Boolean(dtgt?.moved);
      const releasedId = dtgt?.nodeId;
      // Release the cable -> spring physics snaps it back with taut steel-cable recoil!
      dragTargetRef.current = null;
      setDraggingNodeId(null);
      if (wasMoved) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }

      if (wasMoved && releasedId) {
        const b = bodiesRef.current.get(releasedId);
        const anchor = layout.pos.get(releasedId);
        const node = timeline.nodes.find((n) => n.id === releasedId);
        if (b && anchor && node) {
          // Give a tiny extra metallic snap-back impulse proportional to pull displacement
          b.vx = -b.dx * 1.6;
          b.vy = -b.dy * 1.6;
          if (Math.hypot(b.dx, b.dy) > 16) {
            spawnRipple(anchor.x, anchor.y, branchColorMap.get(node.branch) || cfg.accent);
          }
        }
        ensureSimRunning();
      }
    };

    window.addEventListener('mousemove', onWindowMove);
    window.addEventListener('mouseup', onWindowUp);
    return () => {
      window.removeEventListener('mousemove', onWindowMove);
      window.removeEventListener('mouseup', onWindowUp);
    };
  }, [draggingNodeId, zoom, ensureSimRunning, layout.pos, timeline.nodes, branchColorMap, cfg.accent, spawnRipple]);

  const startNodeDrag = (e: React.MouseEvent, nodeId: string) => {
    if (e.button !== 0) return;
    if ((e.target as Element | null)?.closest?.('button, [data-no-drag="true"]')) return;
    e.stopPropagation();
    const cur = bodiesRef.current.get(nodeId) || { dx: 0, dy: 0, vx: 0, vy: 0 };
    dragTargetRef.current = {
      nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      targetDx: cur.dx,
      targetDy: cur.dy,
      moved: false,
    };
    setDraggingNodeId(nodeId);
    setHoveredId(nodeId);
  };

  // Compute full upstream + downstream connected lineage when hovering/pulling a goal
  const activeFocusId = draggingNodeId || hoveredId;
  const lineageSet = useMemo(() => {
    if (activeFocusId) {
      const set = new Set<string>([activeFocusId]);
      const parents = new Map<string, string[]>();
      const children = new Map<string, string[]>();

      for (const e of timeline.edges) {
        parents.set(e.to_goal_id, [...(parents.get(e.to_goal_id) || []), e.from_goal_id]);
        children.set(e.from_goal_id, [...(children.get(e.from_goal_id) || []), e.to_goal_id]);
      }

      const walk = (start: string, adj: Map<string, string[]>) => {
        const q = [start];
        while (q.length > 0) {
          const cur = q.shift()!;
          for (const nxt of adj.get(cur) || []) {
            if (!set.has(nxt)) {
              set.add(nxt);
              q.push(nxt);
            }
          }
        }
      };
      walk(activeFocusId, parents);
      walk(activeFocusId, children);
      return set;
    }

    if (focusedBranch) {
      const set = new Set<string>();
      for (const n of timeline.nodes) {
        if (n.branch === focusedBranch) set.add(n.id);
      }
      for (const e of timeline.edges) {
        if (e.from_branch === focusedBranch || e.to_branch === focusedBranch) {
          set.add(e.from_goal_id);
          set.add(e.to_goal_id);
        }
      }
      return set;
    }

    return null;
  }, [activeFocusId, focusedBranch, timeline.edges, timeline.nodes]);

  const panToCoords = useCallback(
    (targetX: number, targetY: number) => {
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTo({
        left: Math.max(0, targetX * zoom - el.clientWidth / 2),
        top: Math.max(0, targetY * zoom - el.clientHeight / 2),
        behavior: 'smooth',
      });
    },
    [zoom]
  );

  // Canvas drag-to-pan handlers
  const onCanvasMouseDown = (e: React.MouseEvent) => {
    if ((e.target as Element | null)?.closest?.('[data-interactive="true"]')) return;
    const el = scrollRef.current;
    if (!el) return;
    panState.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
  };

  const onCanvasMouseMove = (e: React.MouseEvent) => {
    if (!panState.current.active || !scrollRef.current) return;
    const dx = e.clientX - panState.current.startX;
    const dy = e.clientY - panState.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      panState.current.moved = true;
    }
    scrollRef.current.scrollLeft = panState.current.scrollLeft - dx;
    scrollRef.current.scrollTop = panState.current.scrollTop - dy;
  };

  const endPan = () => {
    panState.current.active = false;
  };

  const onCanvasClick = (e: React.MouseEvent) => {
    if (panState.current.moved) {
      panState.current.moved = false;
      return;
    }
    if ((e.target as Element | null)?.closest?.('[data-interactive="true"]')) return;
    if (focusedBranch) setFocusedBranch(null);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.08 : 0.08;
    setZoom((z) => Math.min(1.5, Math.max(0.55, Number((z + delta).toFixed(2)))));
  };

  const handleToggleBranch = (branchName: string, laneIndex: number) => {
    setFocusedBranch((cur) => {
      const next = cur === branchName ? null : branchName;
      if (next) {
        const y = layout.getLaneY(laneIndex);
        const branchNodes = timeline.nodes.filter((n) => n.branch === next);
        const avgX =
          branchNodes.length > 0
            ? branchNodes.reduce((acc, n) => acc + (livePos.get(n.id)?.x || PAD_LEFT), 0) /
              branchNodes.length
            : PAD_LEFT + STEP_GAP;
        panToCoords(avgX, y);
      }
      return next;
    });
  };

  const mainColor = branchColorMap.get('main') || cfg.textPrimary;

  return (
    <div className="flex flex-col h-full font-mono-geek">
      {/* Header Legend + Zoom Controls */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b text-xs"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
      >
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-semibold tracking-wide" style={{ color: cfg.textPrimary }}>
            {t('timelineHeader')}
          </span>
          <div className="flex items-center gap-1.5 flex-wrap">
            {timeline.branches.map((b) => {
              const col = branchColorMap.get(b.name) || cfg.accent;
              const isFocused = focusedBranch === b.name;
              const isDimmed = Boolean(focusedBranch && !isFocused);
              return (
                <button
                  type="button"
                  key={b.name}
                  onClick={() => handleToggleBranch(b.name, b.lane_index)}
                  title={t('timelineBranchTip')}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 border text-[11px] cursor-pointer transition-opacity duration-150 hover:brightness-125"
                  style={{
                    borderColor: isFocused ? col : `${col}66`,
                    color: col,
                    backgroundColor: isFocused ? `${col}28` : `${col}12`,
                    opacity: isDimmed ? 0.45 : 1,
                  }}
                >
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: col }} />
                  {b.name}
                  {b.is_main && <span className="opacity-70 text-[10px]">MAIN</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden xl:inline text-[10.5px]" style={{ color: cfg.textMuted }}>
            {t('timelineDragHint')}
          </span>

          <div
            className="inline-flex items-center border"
            style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
          >
            <button
              onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))}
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
              onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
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

          <button
            onClick={() => onCreateGoal()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 border text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: cfg.accent,
              color: cfg.accentContrast,
              borderColor: cfg.accent,
            }}
          >
            <Plus className="w-3.5 h-3.5" /> {t('newForkGoal')}
          </button>
        </div>
      </div>

      {/* Interactive Pan/Zoom Sacred Timeline Canvas */}
      <div
        ref={scrollRef}
        onMouseDown={onCanvasMouseDown}
        onMouseMove={onCanvasMouseMove}
        onMouseUp={endPan}
        onMouseLeave={endPan}
        onClick={onCanvasClick}
        onWheel={onWheel}
        className={`relative flex-1 overflow-auto select-none ${
          draggingNodeId ? 'cursor-grabbing' : 'cursor-grab active:cursor-grabbing'
        } ${cfg.isLight ? 'dot-matrix-light' : 'dot-matrix-bg'}`}
      >
        <div
          className="relative origin-top-left"
          style={{
            width: layout.width,
            height: layout.height,
            minWidth: '100%',
            transform: `scale(${zoom})`,
          }}
        >
          {/* Era / Step phase headers */}
          {Array.from({ length: layout.totalSteps }).map((_, stepIdx) => {
            const x = PAD_LEFT + stepIdx * STEP_GAP;
            const eraNames = Array.from(
              new Set(
                timeline.nodes
                  .filter((n) => n.step === stepIdx && n.era)
                  .map((n) => n.era)
              )
            );
            return (
              <button
                type="button"
                key={stepIdx}
                data-interactive="true"
                onClick={() => panToCoords(x, layout.mainY)}
                className="absolute top-3 flex flex-col items-center cursor-pointer hover:opacity-100 opacity-85"
                style={{ left: x - 110, width: 220 }}
              >
                <span className="text-[10px] tracking-widest" style={{ color: cfg.textMuted }}>
                  PHASE 0{stepIdx + 1}
                </span>
                {eraNames.length > 0 && (
                  <span
                    className="text-[11px] font-sans-geek font-medium truncate max-w-full mt-0.5"
                    style={{ color: cfg.textSecondary }}
                  >
                    {eraNames.join(' · ')}
                  </span>
                )}
              </button>
            );
          })}

          {/* Left Strand Labels */}
          {timeline.branches.map((br) => {
            const trackY = layout.getLaneY(br.lane_index);
            const col = branchColorMap.get(br.name) || cfg.accent;
            const isFocused = focusedBranch === br.name;
            const isDimmed = Boolean(focusedBranch && !isFocused);
            return (
              <button
                type="button"
                key={br.name}
                data-interactive="true"
                onClick={() => handleToggleBranch(br.name, br.lane_index)}
                className="absolute left-4 flex items-center gap-2.5 text-left cursor-pointer transition-opacity duration-200"
                style={{
                  top: trackY - 16,
                  width: PAD_LEFT - 44,
                  opacity: isDimmed ? 0.35 : 1,
                }}
              >
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: col }} />
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate" style={{ color: col }}>
                    {br.name}
                  </div>
                  <div className="text-[10px]" style={{ color: cfg.textMuted }}>
                    {br.is_main ? t('mainTrack') : t('branchTrack')}
                  </div>
                </div>
              </button>
            );
          })}

          {/* 60FPS STEEL-TENSION SACRED TIMELINE SVG LAYER */}
          <svg
            width={layout.width}
            height={layout.height}
            className="absolute inset-0 pointer-events-none"
          >
            <defs>
              <linearGradient id="spineFade" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={mainColor} stopOpacity="0.04" />
                <stop offset="10%" stopColor={mainColor} stopOpacity="0.34" />
                <stop offset="90%" stopColor={mainColor} stopOpacity="0.34" />
                <stop offset="100%" stopColor={mainColor} stopOpacity="0.04" />
              </linearGradient>
            </defs>

            {/* Ambient Sacred Timeline Spine + Parallel Track Guides */}
            <g opacity={activeFocusId || focusedBranch ? 0.3 : 1} className="transition-opacity duration-200">
              {timeline.branches
                .filter((b) => !b.is_main)
                .map((b) => {
                  const ty = layout.getLaneY(b.lane_index);
                  const col = branchColorMap.get(b.name) || cfg.accent;
                  return (
                    <line
                      key={`guide-${b.name}`}
                      x1={PAD_LEFT - 45}
                      y1={ty}
                      x2={layout.width - 40}
                      y2={ty}
                      stroke={col}
                      strokeOpacity={focusedBranch === b.name ? 0.42 : 0.14}
                      strokeWidth={focusedBranch === b.name ? 1.6 : 1}
                      strokeDasharray="4 8"
                    />
                  );
                })}
              <line
                x1={PAD_LEFT - 70}
                y1={layout.mainY}
                x2={layout.width - 50}
                y2={layout.mainY}
                stroke="url(#spineFade)"
                strokeWidth={12}
                strokeOpacity={0.22}
              />
              <line
                x1={PAD_LEFT - 70}
                y1={layout.mainY}
                x2={layout.width - 50}
                y2={layout.mainY}
                stroke="url(#spineFade)"
                strokeWidth={2}
              />
              <path
                d={buildWavePath(PAD_LEFT - 50, layout.width - 60, layout.mainY, 6.5, 220)}
                fill="none"
                stroke={mainColor}
                strokeOpacity={0.18}
                strokeWidth={1}
              />
              <path
                d={buildWavePath(PAD_LEFT - 50, layout.width - 60, layout.mainY, -5.5, 260)}
                fill="none"
                stroke={cfg.accent}
                strokeOpacity={0.15}
                strokeWidth={1}
              />
            </g>

            {/* Steel-Tension S-Curve Cables (tighten under strain + braided filament twangs with recoil!) */}
            {timeline.edges.map((edge) => {
              const from = livePos.get(edge.from_goal_id);
              const to = livePos.get(edge.to_goal_id);
              if (!from || !to) return null;

              // Tension on this cable from either endpoint being pulled or oscillating
              const edgeTension = Math.max(from.tension, to.tension);
              const edgeVibration = Math.min(10, (from.speed + to.speed) * 0.012);

              // As tension increases, control handle factor pulls tighter (0.54 -> 0.34), making the curve feel like a taut steel cable!
              const handleFactor = 0.54 - edgeTension * 0.2;
              const dx = Math.max(Math.abs(to.x - from.x), 90);
              const cp1x = from.x + dx * handleFactor;
              const cp2x = to.x - dx * handleFactor;
              const mainPath = `M ${from.x} ${from.y} C ${cp1x} ${from.y}, ${cp2x} ${to.y}, ${to.x} ${to.y}`;

              // Companion braided filament vibrates out-of-phase during metallic recoil
              const baseBraid = edge.from_lane === edge.to_lane ? 5 : 7;
              const braidOffset = baseBraid + edgeVibration;
              const braidPath = `M ${from.x} ${from.y} C ${cp1x} ${from.y + braidOffset}, ${cp2x} ${to.y - braidOffset}, ${to.x} ${to.y}`;

              const strokeColor =
                edge.edge_type === 'branch_fork'
                  ? branchColorMap.get(edge.to_branch) || cfg.accent
                  : edge.edge_type === 'branch_merge'
                  ? branchColorMap.get(edge.from_branch) || cfg.accent
                  : branchColorMap.get(edge.to_branch) || mainColor;

              const isLineageActive = Boolean(
                lineageSet &&
                  lineageSet.has(edge.from_goal_id) &&
                  lineageSet.has(edge.to_goal_id)
              );
              const isHighlighted = !lineageSet || isLineageActive;
              const isStrained = edgeTension > 0.05;

              return (
                <g
                  key={edge.id}
                  opacity={isHighlighted ? 1 : 0.16}
                  className="transition-opacity duration-200"
                >
                  {/* Strain aura intensifies smoothly as steel cable tightens */}
                  <path
                    d={mainPath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={9 + edgeTension * 6}
                    strokeOpacity={0.1 + edgeTension * 0.18 + (isLineageActive ? 0.06 : 0)}
                    strokeLinecap="round"
                  />
                  {/* Braided steel companion filament */}
                  <path
                    d={braidPath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={isStrained ? 1.4 : 1.1}
                    strokeOpacity={0.34 + edgeTension * 0.35}
                  />
                  {/* Primary taut steel cable */}
                  <path
                    d={mainPath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={
                      (edge.edge_type === 'mainline' ? 3.2 : 2.6) +
                      edgeTension * 1.1 +
                      (isLineageActive ? 0.5 : 0)
                    }
                    strokeLinecap="round"
                  />
                  {/* Flowing light pulse along cable */}
                  <path
                    d={mainPath}
                    fill="none"
                    stroke={cfg.isLight ? cfg.rootBg : '#ffffff'}
                    strokeWidth={isStrained || isLineageActive ? 1.9 : 1.5}
                    strokeOpacity={
                      isStrained ? 0.92 : isLineageActive ? 0.82 : cfg.isLight ? 0.72 : 0.58
                    }
                    strokeDasharray="18 54"
                    strokeLinecap="round"
                    className={
                      isStrained || isLineageActive
                        ? 'timeline-flow-fast'
                        : edge.edge_type === 'mainline'
                        ? 'timeline-flow'
                        : 'timeline-flow-slow'
                    }
                  />
                </g>
              );
            })}

            {/* Click & Snap-Back Shockwave Ripples */}
            {ripples.map((r) => (
              <circle
                key={r.id}
                cx={r.x}
                cy={r.y}
                r={18}
                fill="none"
                stroke={r.color}
                strokeWidth={2}
                className="nexus-ripple"
              />
            ))}

            {/* Taut Anchor Tethers + Pullable Nexus Progress Orbs */}
            {timeline.nodes.map((node) => {
              const p = livePos.get(node.id);
              if (!p) return null;
              const col = branchColorMap.get(node.branch) || cfg.accent;
              const isHighlighted = !lineageSet || lineageSet.has(node.id);
              const isFocused = activeFocusId === node.id;
              const isDragging = draggingNodeId === node.id;
              const stemEndY = p.cardAbove ? p.y - STEM_LEN : p.y + STEM_LEN;

              const radius = isFocused || p.tension > 0.15 ? 17 : 15;
              const circumference = 2 * Math.PI * radius;
              const dashOffset =
                circumference * (1 - Math.min(100, Math.max(0, node.progress.percent)) / 100);

              return (
                <g
                  key={`orb-${node.id}`}
                  opacity={isHighlighted ? 1 : 0.2}
                  className="transition-opacity duration-200"
                >
                  {/* Visible taut steel anchor tether while being pulled or recoiling */}
                  {p.tension > 0.03 && (
                    <g opacity={0.35 + p.tension * 0.5}>
                      <line
                        x1={p.baseX}
                        y1={p.baseY}
                        x2={p.x}
                        y2={p.y}
                        stroke={col}
                        strokeWidth={1.2 + p.tension * 1.4}
                        strokeDasharray="2 3"
                      />
                      <circle
                        cx={p.baseX}
                        cy={p.baseY}
                        r={3.5 + p.tension * 2}
                        fill="none"
                        stroke={col}
                        strokeWidth={1.4}
                      />
                    </g>
                  )}

                  {/* Vertical stem connecting orb to floating card */}
                  <line
                    x1={p.x}
                    y1={p.cardAbove ? p.y - radius - 2 : p.y + radius + 2}
                    x2={p.x}
                    y2={stemEndY}
                    stroke={col}
                    strokeWidth={isFocused || p.tension > 0.1 ? 2 : 1.2}
                    strokeOpacity={isFocused || p.tension > 0.1 ? 0.92 : 0.55}
                    strokeDasharray={isFocused || p.tension > 0.1 ? undefined : '2 3'}
                  />
                  <circle cx={p.x} cy={stemEndY} r={isFocused ? 3 : 2.5} fill={col} />

                  {/* Pullable Nexus Orb Hit Target */}
                  <g
                    data-interactive="true"
                    onMouseEnter={() => !draggingNodeId && setHoveredId(node.id)}
                    onMouseLeave={() => !draggingNodeId && setHoveredId(null)}
                    onMouseDown={(e) => startNodeDrag(e, node.id)}
                    onClick={() => {
                      if (suppressClickRef.current) return;
                      spawnRipple(p.x, p.y, col);
                      onSelectGoal(node.id);
                    }}
                    className={`pointer-events-auto ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                  >
                    <circle cx={p.x} cy={p.y} r={24} fill="transparent" />

                    {(node.status === 'active' ||
                      node.topology_role === 'fork' ||
                      node.topology_role === 'merge') && (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={22}
                        fill="none"
                        stroke={col}
                        strokeWidth={1.2}
                        className="nexus-pulse"
                      />
                    )}

                    {(isFocused || p.tension > 0.12) && (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={21 + p.tension * 3}
                        fill="none"
                        stroke={col}
                        strokeWidth={1.4}
                        strokeOpacity={0.6 + p.tension * 0.35}
                        strokeDasharray="4 4"
                      />
                    )}

                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={radius}
                      fill={cfg.rootBg}
                      stroke={isFocused || p.tension > 0.1 ? col : cfg.borderStrong}
                      strokeWidth={isFocused || p.tension > 0.1 ? 2 : 1.5}
                    />

                    {/* Progress ring */}
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={radius}
                      fill="none"
                      stroke={node.progress.percent >= 100 ? cfg.success : col}
                      strokeWidth={3}
                      strokeDasharray={circumference}
                      strokeDashoffset={dashOffset}
                      strokeLinecap="round"
                      transform={`rotate(-90 ${p.x} ${p.y})`}
                    />

                    {/* Inner Nexus core */}
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={isFocused ? 9.5 : 8}
                      fill={node.progress.percent >= 100 ? cfg.success : col}
                      opacity={0.22 + p.tension * 0.2}
                    />
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={isFocused ? 6.2 : 5.2}
                      fill={node.progress.percent >= 100 ? cfg.success : col}
                    />
                  </g>
                </g>
              );
            })}
          </svg>

          {/* Empty state */}
          {timeline.nodes.length === 0 && (
            <div
              data-interactive="true"
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border p-6 text-center space-y-3"
              style={{
                backgroundColor: cfg.panelBg,
                borderColor: cfg.borderStrong,
                color: cfg.textSecondary,
              }}
            >
              <div className="text-xs font-bold" style={{ color: cfg.textPrimary }}>
                {t('noGoalsTitle')}
              </div>
              <div className="text-[11px] font-sans-geek">
                {t('noGoalsDesc')}
              </div>
              <button
                onClick={() => onCreateGoal()}
                className="inline-flex items-center gap-1 px-3 py-1.5 border text-xs font-bold cursor-pointer"
                style={{
                  backgroundColor: cfg.accent,
                  color: cfg.accentContrast,
                  borderColor: cfg.accent,
                }}
              >
                <Plus className="w-3.5 h-3.5" /> {t('createFirstGoal')}
              </button>
            </div>
          )}

          {/* Floating Crisp Goal Cards (pullable with steel-cable spring snap-back!) */}
          {timeline.nodes.map((node) => {
            const p = livePos.get(node.id);
            if (!p) return null;
            const col = branchColorMap.get(node.branch) || cfg.accent;
            const isHighlighted = !lineageSet || lineageSet.has(node.id);
            const isHovered = hoveredId === node.id;
            const isDragging = draggingNodeId === node.id;

            const cardLeft = p.x - CARD_W / 2;
            const cardTop = p.cardAbove
              ? p.y - STEM_LEN - CARD_H
              : p.y + STEM_LEN;

            return (
              <div
                key={node.id}
                data-interactive="true"
                onMouseEnter={() => !draggingNodeId && setHoveredId(node.id)}
                onMouseLeave={() => !draggingNodeId && setHoveredId(null)}
                onMouseDown={(e) => startNodeDrag(e, node.id)}
                className={`absolute border flex flex-col overflow-hidden ${
                  isDragging ? 'cursor-grabbing' : 'transition-opacity duration-200'
                }`}
                style={{
                  left: cardLeft,
                  top: cardTop,
                  width: CARD_W,
                  height: CARD_H,
                  zIndex: isDragging ? 30 : isHovered || p.tension > 0.05 ? 20 : 1,
                  backgroundColor:
                    isHovered || isDragging || p.tension > 0.1 ? cfg.cardHoverBg : cfg.cardBg,
                  borderColor:
                    isHovered || isDragging || p.tension > 0.1 ? col : cfg.border,
                  opacity: isHighlighted ? 1 : 0.24,
                  boxShadow:
                    isHovered || isDragging || p.tension > 0.1
                      ? cfg.isLight
                        ? `0 10px 26px rgba(17,17,20,0.14), 0 0 0 1px ${col}66`
                        : `0 12px 32px rgba(0,0,0,0.58), 0 0 0 1px ${col}55`
                      : cfg.isLight
                      ? '0 2px 10px rgba(17,17,20,0.06)'
                      : '0 4px 16px rgba(0,0,0,0.34)',
                }}
              >
                {/* Top progress hairline */}
                <div className="h-[2px] w-full shrink-0" style={{ backgroundColor: `${col}22` }}>
                  <div
                    className="h-full"
                    style={{
                      width: `${Math.min(100, node.progress.percent)}%`,
                      backgroundColor: node.progress.percent >= 100 ? cfg.success : col,
                    }}
                  />
                </div>

                {/* Pullable Header */}
                <div
                  className={`px-2.5 py-1.5 flex items-center justify-between gap-1.5 border-b text-[10.5px] ${
                    isDragging ? 'cursor-grabbing' : 'cursor-grab'
                  }`}
                  style={{ borderColor: cfg.border, backgroundColor: cfg.panelBgAlt }}
                >
                  <div className="flex items-center gap-1 min-w-0">
                    <GripHorizontal
                      className="w-3 h-3 shrink-0 opacity-40"
                      style={{ color: cfg.textMuted }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (dragTargetRef.current?.moved) return;
                        spawnRipple(p.x, p.y, col);
                        onSelectGoal(node.id);
                      }}
                      className="font-bold hover:underline cursor-pointer shrink-0"
                      style={{ color: col }}
                    >
                      {node.id}
                    </button>
                    <span
                      className="inline-flex items-center gap-0.5 text-[9.5px] px-1 border shrink-0"
                      style={{ borderColor: cfg.border, color: cfg.textMuted }}
                    >
                      {node.topology_role === 'fork' && <GitBranch className="w-2.5 h-2.5" />}
                      {node.topology_role === 'merge' && <GitMerge className="w-2.5 h-2.5" />}
                      {t(ROLE_KEYS[node.topology_role])}
                    </span>
                    {node.parent_goal && (
                      <span
                        className="text-[9px] px-1 border truncate"
                        style={{ borderColor: cfg.border, color: cfg.textMuted }}
                        title={`parent_goal: ${node.parent_goal}`}
                      >
                        ⊂{node.parent_goal}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onCreateGoal(node.id)}
                      title={t('branchGoalTip')}
                      className="px-1 border text-[9px] font-bold hover:bg-white/10 cursor-pointer"
                      style={{ borderColor: `${col}66`, color: col }}
                    >
                      +G
                    </button>
                    <button
                      type="button"
                      onClick={() => onCreateTask(node.id)}
                      title={t('branchTaskTip')}
                      className="px-1 border text-[9px] font-bold hover:bg-white/10 cursor-pointer"
                      style={{ borderColor: cfg.border, color: cfg.textSecondary }}
                    >
                      +T
                    </button>
                    <span
                      className="font-bold ml-0.5"
                      style={{
                        color: node.progress.percent >= 100 ? cfg.success : col,
                      }}
                    >
                      {Math.round(node.progress.percent)}%
                    </span>
                  </div>
                </div>

                {/* Title */}
                <div
                  onClick={() => {
                    if (dragTargetRef.current?.moved) return;
                    spawnRipple(p.x, p.y, col);
                    onSelectGoal(node.id);
                  }}
                  className="px-2.5 pt-1.5 pb-1 text-xs font-semibold line-clamp-1 font-sans-geek cursor-pointer hover:underline"
                  style={{ color: cfg.textPrimary }}
                  title={node.title}
                >
                  {node.title}
                </div>

                {/* Nested Tasks List */}
                <div data-no-drag="true" className="flex-1 overflow-y-auto px-2 py-0.5 space-y-0.5">
                  {!node.tasks || node.tasks.length === 0 ? (
                    <div className="text-[10.5px] px-1" style={{ color: cfg.textMuted }}>
                      {t('noSubTasks')}
                    </div>
                  ) : (
                    node.tasks.map((tk) => {
                      const vis = getStatusVisual(tk.effective_status, palette);
                      const indent = Math.min(tk.depth || 0, 3) * 10;
                      return (
                        <button
                          key={tk.id}
                          onClick={() => {
                            spawnRipple(p.x, p.y, vis.dot);
                            onSelectTask(tk.id);
                          }}
                          className="w-full text-left flex items-center gap-1.5 px-1.5 py-0.5 text-[11px] hover:bg-white/8 transition-colors cursor-pointer"
                          style={{ color: cfg.textPrimary, paddingLeft: 6 + indent }}
                        >
                          {(tk.depth || 0) > 0 && (
                            <span className="opacity-45 text-[9.5px] shrink-0">└</span>
                          )}
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: vis.dot }}
                          />
                          <span className="opacity-55 shrink-0 text-[10px]">{tk.id}</span>
                          <span className="truncate flex-1 font-sans-geek">{tk.title}</span>
                          {(tk.subtask_count || 0) > 0 && (
                            <span className="opacity-55 shrink-0 text-[9.5px]">
                              +{tk.subtask_count}
                            </span>
                          )}
                          {tk.is_auto_stalled && (
                            <AlertTriangle
                              className="w-3 h-3 shrink-0"
                              style={{ color: cfg.danger }}
                            />
                          )}
                          {tk.commits_count > 0 && (
                            <span className="inline-flex items-center gap-0.5 opacity-55 shrink-0 text-[10px]">
                              <GitCommitHorizontal className="w-2.5 h-2.5" />
                              {tk.commits_count}
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Footer */}
                <div
                  className="px-2.5 py-1 border-t flex items-center justify-between text-[10px]"
                  style={{
                    borderColor: cfg.border,
                    backgroundColor: cfg.panelBg,
                    color: cfg.textMuted,
                  }}
                >
                  <span style={{ color: getAgentColor(node.owner_agent, agents, palette) }}>
                    @{node.owner_agent || 'unassigned'}
                  </span>
                  <span>
                    {node.progress.completed}/{node.progress.total} DONE
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// Generates a smooth gentle sine-like cubic wave path for the Marvel timeline whisper strands
function buildWavePath(startX: number, endX: number, centerY: number, amp: number, period: number): string {
  const parts: string[] = [`M ${startX} ${centerY}`];
  let x = startX;
  let dir = 1;
  const half = period / 2;
  while (x < endX) {
    const nextX = Math.min(x + half, endX);
    const midX = (x + nextX) / 2;
    parts.push(`Q ${midX} ${centerY + amp * dir}, ${nextX} ${centerY}`);
    x = nextX;
    dir *= -1;
  }
  return parts.join(' ');
}
