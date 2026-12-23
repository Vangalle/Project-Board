import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  Maximize2,
  Play,
  Plus,
  Square,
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

const STEP_GAP = 340;
const PAD_LEFT = 210;
const LANE_BAND = 212; // Uniform collision-free vertical spacing between parallel branches
const CARD_W = 248;
const CARD_H = 148;
const STEM_LEN = 26;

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
  const [replayEpoch, setReplayEpoch] = useState(0);
  const [playingStep, setPlayingStep] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{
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

  const branchColorMap = useMemo(() => {
    const m = new Map<string, string>();
    timeline.branches.forEach((b, idx) => {
      m.set(b.name, cfg.timelineColors[idx % cfg.timelineColors.length]);
    });
    return m;
  }, [timeline.branches, cfg.timelineColors]);

  // Symmetric multiverse track layout: main (lane 0) runs through the center spine;
  // odd branches (1, 3, 5...) sweep cleanly UPWARD above main, even branches (2, 4, 6...) sweep DOWNWARD below main!
  const layout = useMemo(() => {
    const pos = new Map<string, { x: number; y: number; cardAbove: boolean }>();
    const slotUsed = new Map<string, number>();

    const maxLane = Math.max(...timeline.branches.map((b) => b.lane_index), 0);
    const upperTiers = Math.ceil(maxLane / 2); // lanes 1, 3, 5...
    const lowerTiers = Math.floor(maxLane / 2); // lanes 2, 4, 6...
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

    // Track which steps already have an upper-tier-1 (lane 1) node so main cards never collide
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

  const spawnRipple = useCallback((x: number, y: number, color: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setRipples((prev) => [...prev, { id, x, y, color }].slice(-12));
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 900);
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
    // Auto-fit when a multi-branch timeline exceeds the viewport so all parallel tracks shine immediately
    const id = window.requestAnimationFrame(() => fitToCanvas());
    return () => window.cancelAnimationFrame(id);
  }, [fitToCanvas, timeline.nodes.length, timeline.branches.length]);

  // Chronological TVA Replay animation across steps
  useEffect(() => {
    if (playingStep === null) return;
    // Ignite ripples on all nodes at the active scan step
    for (const node of timeline.nodes) {
      if (node.step === playingStep) {
        const p = layout.pos.get(node.id);
        if (p) {
          spawnRipple(p.x, p.y, branchColorMap.get(node.branch) || cfg.accent);
        }
      }
    }
    const timer = window.setTimeout(() => {
      if (playingStep + 1 < layout.totalSteps) {
        setPlayingStep(playingStep + 1);
      } else {
        setPlayingStep(null);
      }
    }, 780);
    return () => window.clearTimeout(timer);
  }, [playingStep, layout.totalSteps, layout.pos, timeline.nodes, branchColorMap, cfg.accent, spawnRipple]);

  const toggleReplay = () => {
    if (playingStep !== null) {
      setPlayingStep(null);
      return;
    }
    setFocusedBranch(null);
    setHoveredId(null);
    setReplayEpoch((e) => e + 1);
    setPlayingStep(0);
  };

  // Compute full upstream + downstream connected lineage when hovering a goal (or spotlighting a branch)
  const lineageSet = useMemo(() => {
    if (hoveredId) {
      const set = new Set<string>([hoveredId]);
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
      walk(hoveredId, parents);
      walk(hoveredId, children);
      return set;
    }

    if (focusedBranch) {
      const set = new Set<string>();
      for (const n of timeline.nodes) {
        if (n.branch === focusedBranch) set.add(n.id);
      }
      // Also keep immediate fork origin & merge destination connected so branch context stays coherent
      for (const e of timeline.edges) {
        if (e.from_branch === focusedBranch || e.to_branch === focusedBranch) {
          set.add(e.from_goal_id);
          set.add(e.to_goal_id);
        }
      }
      return set;
    }

    return null;
  }, [hoveredId, focusedBranch, timeline.edges, timeline.nodes]);

  const nodeStepMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of timeline.nodes) m.set(n.id, n.step);
    return m;
  }, [timeline.nodes]);

  // Smooth pan to center a specific branch or phase when clicked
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

  // Drag-to-pan handlers
  const onMouseDown = (e: React.MouseEvent) => {
    if ((e.target as Element | null)?.closest?.('[data-interactive="true"]')) return;
    const el = scrollRef.current;
    if (!el) return;
    dragState.current = {
      active: true,
      moved: false,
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
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragState.current.moved = true;
    }
    scrollRef.current.scrollLeft = dragState.current.scrollLeft - dx;
    scrollRef.current.scrollTop = dragState.current.scrollTop - dy;
  };

  const endDrag = () => {
    dragState.current.active = false;
  };

  const onCanvasClick = (e: React.MouseEvent) => {
    if (dragState.current.moved) {
      dragState.current.moved = false;
      return;
    }
    if ((e.target as Element | null)?.closest?.('[data-interactive="true"]')) return;
    if (focusedBranch) setFocusedBranch(null);
  };

  // Ctrl / Cmd + Wheel smooth zoom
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
            ? branchNodes.reduce((acc, n) => acc + (layout.pos.get(n.id)?.x || PAD_LEFT), 0) /
              branchNodes.length
            : PAD_LEFT + STEP_GAP;
        panToCoords(avgX, y);
        for (const n of branchNodes) {
          const p = layout.pos.get(n.id);
          if (p) spawnRipple(p.x, p.y, branchColorMap.get(next) || cfg.accent);
        }
      }
      return next;
    });
  };

  const mainColor = branchColorMap.get('main') || cfg.textPrimary;
  const scanBeamX = playingStep !== null ? PAD_LEFT + playingStep * STEP_GAP : null;

  return (
    <div className="flex flex-col h-full font-mono-geek">
      {/* Header Legend + Replay + Zoom Controls */}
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
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 border text-[11px] cursor-pointer transition-all duration-200 hover:brightness-125 active:scale-95"
                  style={{
                    borderColor: isFocused ? col : `${col}66`,
                    color: col,
                    backgroundColor: isFocused ? `${col}28` : `${col}12`,
                    opacity: isDimmed ? 0.45 : 1,
                    boxShadow: isFocused ? `0 0 12px ${col}44` : undefined,
                  }}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${isFocused ? 'animate-ping' : ''}`}
                    style={{ backgroundColor: col, boxShadow: `0 0 8px ${col}` }}
                  />
                  {b.name}
                  {b.is_main && <span className="opacity-70 text-[10px]">MAIN</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Chronological Replay Trigger */}
          {timeline.nodes.length > 0 && (
            <button
              type="button"
              onClick={toggleReplay}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 border text-[11px] font-semibold cursor-pointer transition-all hover:brightness-115 active:scale-95"
              style={{
                borderColor: playingStep !== null ? cfg.accent : cfg.borderStrong,
                backgroundColor: playingStep !== null ? cfg.accentSoft : cfg.rootBg,
                color: playingStep !== null ? cfg.accentText : cfg.textSecondary,
              }}
            >
              {playingStep !== null ? (
                <>
                  <Square className="w-3 h-3 fill-current" /> {t('timelinePlaying')}
                </>
              ) : (
                <>
                  <Play className="w-3 h-3 fill-current" /> {t('timelineReplay')}
                </>
              )}
            </button>
          )}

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
            className="inline-flex items-center gap-1 px-2.5 py-1.5 border text-xs font-semibold cursor-pointer transition-transform active:scale-95"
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
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={endDrag}
        onMouseLeave={endDrag}
        onClick={onCanvasClick}
        onWheel={onWheel}
        className={`relative flex-1 overflow-auto cursor-grab active:cursor-grabbing select-none ${
          cfg.isLight ? 'dot-matrix-light' : 'dot-matrix-bg'
        }`}
      >
        <div
          key={`canvas-${replayEpoch}`}
          className="relative origin-top-left transition-transform duration-200 ease-out"
          style={{
            width: layout.width,
            height: layout.height,
            minWidth: '100%',
            transform: `scale(${zoom})`,
          }}
        >
          {/* Era / Step interactive phase headers */}
          {Array.from({ length: layout.totalSteps }).map((_, stepIdx) => {
            const x = PAD_LEFT + stepIdx * STEP_GAP;
            const eraNames = Array.from(
              new Set(
                timeline.nodes
                  .filter((n) => n.step === stepIdx && n.era)
                  .map((n) => n.era)
              )
            );
            const isStepScanning = playingStep === stepIdx;
            return (
              <button
                type="button"
                key={stepIdx}
                data-interactive="true"
                onClick={() => {
                  panToCoords(x, layout.mainY);
                  for (const n of timeline.nodes) {
                    if (n.step === stepIdx) {
                      const p = layout.pos.get(n.id);
                      if (p) spawnRipple(p.x, p.y, branchColorMap.get(n.branch) || cfg.accent);
                    }
                  }
                }}
                className="absolute top-3 flex flex-col items-center cursor-pointer group transition-transform duration-200 hover:scale-105"
                style={{ left: x - 110, width: 220 }}
              >
                <span
                  className="text-[10px] tracking-widest px-2 py-0.5 border transition-all duration-300"
                  style={{
                    color: isStepScanning ? cfg.accentText : cfg.textMuted,
                    borderColor: isStepScanning ? cfg.accent : 'transparent',
                    backgroundColor: isStepScanning ? cfg.accentSoft : 'transparent',
                    boxShadow: isStepScanning ? `0 0 12px ${cfg.accent}44` : undefined,
                  }}
                >
                  PHASE 0{stepIdx + 1}
                </span>
                {eraNames.length > 0 && (
                  <span
                    className="text-[11px] font-sans-geek font-medium truncate max-w-full mt-0.5 transition-colors group-hover:opacity-100"
                    style={{ color: isStepScanning ? cfg.textPrimary : cfg.textSecondary }}
                  >
                    {eraNames.join(' · ')}
                  </span>
                )}
              </button>
            );
          })}

          {/* Left Strand Labels anchored on each flowing track (clickable to spotlight branch) */}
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
                className="absolute left-4 flex items-center gap-2.5 text-left cursor-pointer transition-all duration-300 hover:translate-x-1"
                style={{
                  top: trackY - 16,
                  width: PAD_LEFT - 44,
                  opacity: isDimmed ? 0.35 : 1,
                }}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 transition-transform duration-300"
                  style={{
                    backgroundColor: col,
                    boxShadow: isFocused ? `0 0 16px ${col}` : `0 0 10px ${col}`,
                    transform: isFocused ? 'scale(1.35)' : undefined,
                  }}
                />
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

          {/* SILKY MARVEL SACRED TIMELINE SVG LAYER */}
          <svg
            width={layout.width}
            height={layout.height}
            className="absolute inset-0 pointer-events-none"
          >
            <defs>
              <filter id="sacredGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="5.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <filter id="photonGlow" x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="3.2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <linearGradient id="spineFade" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={mainColor} stopOpacity="0.05" />
                <stop offset="10%" stopColor={mainColor} stopOpacity="0.38" />
                <stop offset="90%" stopColor={mainColor} stopOpacity="0.38" />
                <stop offset="100%" stopColor={mainColor} stopOpacity="0.05" />
              </linearGradient>
              <linearGradient id="chronosBeam" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor={cfg.accent} stopOpacity="0" />
                <stop offset="20%" stopColor={cfg.accent} stopOpacity="0.45" />
                <stop offset="80%" stopColor={cfg.accent} stopOpacity="0.45" />
                <stop offset="100%" stopColor={cfg.accent} stopOpacity="0" />
              </linearGradient>
              <clipPath id="spineWaveClip">
                <rect x={PAD_LEFT - 50} y={layout.mainY - 24} width={layout.width - PAD_LEFT} height={48} />
              </clipPath>
            </defs>

            {/* Subtle Phase vertical guide lines + Chronos Scanner Beam during Replay */}
            {Array.from({ length: layout.totalSteps }).map((_, stepIdx) => {
              const x = PAD_LEFT + stepIdx * STEP_GAP;
              const active = playingStep === stepIdx;
              return (
                <line
                  key={`step-guide-${stepIdx}`}
                  x1={x}
                  y1={46}
                  x2={x}
                  y2={layout.height - 24}
                  stroke={active ? cfg.accent : cfg.border}
                  strokeOpacity={active ? 0.55 : 0.25}
                  strokeWidth={active ? 1.5 : 1}
                  strokeDasharray={active ? undefined : '3 7'}
                  className="transition-all duration-300"
                />
              );
            })}

            {scanBeamX !== null && (
              <g
                className="timeline-scan-beam"
                style={{
                  transform: `translateX(${scanBeamX}px)`,
                  transition: 'transform 680ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                <rect
                  x={-16}
                  y={36}
                  width={32}
                  height={layout.height - 56}
                  fill="url(#chronosBeam)"
                  opacity={0.22}
                />
                <line
                  x1={0}
                  y1={36}
                  x2={0}
                  y2={layout.height - 20}
                  stroke={cfg.accent}
                  strokeWidth={2}
                  filter="url(#sacredGlow)"
                />
              </g>
            )}

            {/* Continuous Silky Sacred Timeline Ambient Spine + Parallel Track Guides */}
            <g opacity={hoveredId || focusedBranch ? 0.32 : 1} className="transition-opacity duration-300">
              {timeline.branches
                .filter((b) => !b.is_main)
                .map((b) => {
                  const ty = layout.getLaneY(b.lane_index);
                  const col = branchColorMap.get(b.name) || cfg.accent;
                  const isTrackFocused = focusedBranch === b.name;
                  return (
                    <line
                      key={`guide-${b.name}`}
                      x1={PAD_LEFT - 45}
                      y1={ty}
                      x2={layout.width - 40}
                      y2={ty}
                      stroke={col}
                      strokeOpacity={isTrackFocused ? 0.45 : 0.14}
                      strokeWidth={isTrackFocused ? 1.8 : 1}
                      strokeDasharray="4 8"
                      className="transition-all duration-300"
                    />
                  );
                })}
              <line
                x1={PAD_LEFT - 70}
                y1={layout.mainY}
                x2={layout.width - 50}
                y2={layout.mainY}
                stroke="url(#spineFade)"
                strokeWidth={10}
                filter="url(#sacredGlow)"
              />
              <line
                x1={PAD_LEFT - 70}
                y1={layout.mainY}
                x2={layout.width - 50}
                y2={layout.mainY}
                stroke="url(#spineFade)"
                strokeWidth={2}
              />
              {/* Living drifting wave filaments woven along the Sacred Timeline */}
              <g clipPath="url(#spineWaveClip)">
                <path
                  d={buildWavePath(PAD_LEFT - 270, layout.width + 220, layout.mainY, 6.5, 220)}
                  fill="none"
                  stroke={mainColor}
                  strokeOpacity={0.22}
                  strokeWidth={1.1}
                  className="timeline-wave-drift"
                />
                <path
                  d={buildWavePath(PAD_LEFT - 50, layout.width + 260, layout.mainY, -5.5, 260)}
                  fill="none"
                  stroke={cfg.accent}
                  strokeOpacity={0.18}
                  strokeWidth={1.1}
                  className="timeline-wave-drift-reverse"
                />
              </g>
            </g>

            {/* Silky Tangent-Continuous S-Curve Edges (Forks, Mainline, Merges) */}
            {timeline.edges.map((edge, edgeIdx) => {
              const from = layout.pos.get(edge.from_goal_id);
              const to = layout.pos.get(edge.to_goal_id);
              if (!from || !to) return null;

              const dx = Math.max(to.x - from.x, 90);
              const cp1x = from.x + dx * 0.54;
              const cp2x = to.x - dx * 0.54;
              const mainPath = `M ${from.x} ${from.y} C ${cp1x} ${from.y}, ${cp2x} ${to.y}, ${to.x} ${to.y}`;

              const braidOffset = edge.from_lane === edge.to_lane ? 5 : 7;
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
              const fromStep = nodeStepMap.get(edge.from_goal_id) ?? 0;
              const toStep = nodeStepMap.get(edge.to_goal_id) ?? 0;
              const isReplayActive =
                playingStep !== null && (fromStep === playingStep || toStep === playingStep);
              const showPhotons = isLineageActive || isReplayActive;
              const drawDelay = `${fromStep * 120 + (edgeIdx % 3) * 45}ms`;

              return (
                <g
                  key={edge.id}
                  opacity={
                    playingStep !== null && fromStep > playingStep
                      ? 0.14
                      : isHighlighted
                      ? 1
                      : 0.14
                  }
                  className="transition-opacity duration-300"
                >
                  {/* Soft luminous aura (expands subtly when lineage highlighted) */}
                  <path
                    d={mainPath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={
                      showPhotons
                        ? cfg.isLight
                          ? 11
                          : 15
                        : cfg.isLight
                        ? 8
                        : 11
                    }
                    strokeOpacity={showPhotons ? 0.24 : cfg.isLight ? 0.12 : 0.14}
                    strokeLinecap="round"
                    filter="url(#sacredGlow)"
                    className="transition-all duration-300"
                  />
                  {/* Organic companion whisper filament */}
                  <path
                    d={braidPath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={showPhotons ? 1.5 : 1.1}
                    strokeOpacity={showPhotons ? 0.55 : 0.34}
                    pathLength={1}
                    className="timeline-edge-draw"
                    style={{ animationDelay: drawDelay }}
                  />
                  {/* Primary silky vector strand with entrance draw-in */}
                  <path
                    d={mainPath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={
                      showPhotons
                        ? edge.edge_type === 'mainline'
                          ? 4.2
                          : 3.6
                        : edge.edge_type === 'mainline'
                        ? 3.4
                        : 2.8
                    }
                    strokeLinecap="round"
                    pathLength={1}
                    className="timeline-edge-draw transition-all duration-200"
                    style={{ animationDelay: drawDelay }}
                  />
                  {/* Animated flowing light pulse gliding along the strand (accelerates on hover!) */}
                  <path
                    d={mainPath}
                    fill="none"
                    stroke={cfg.isLight ? cfg.rootBg : '#ffffff'}
                    strokeWidth={showPhotons ? 2.1 : 1.6}
                    strokeOpacity={showPhotons ? 0.88 : cfg.isLight ? 0.75 : 0.62}
                    strokeDasharray={showPhotons ? '22 44' : '16 56'}
                    strokeLinecap="round"
                    className={
                      showPhotons
                        ? 'timeline-flow-fast'
                        : edge.edge_type === 'mainline'
                        ? 'timeline-flow'
                        : 'timeline-flow-slow'
                    }
                  />
                  {/* Live energy photon sparks racing along the exact Bezier path when lineage or replay is active */}
                  {showPhotons && (
                    <>
                      <circle r={3.6} fill={cfg.isLight ? strokeColor : '#ffffff'} filter="url(#photonGlow)">
                        <animateMotion
                          dur={edge.edge_type === 'mainline' ? '1.35s' : '1.65s'}
                          repeatCount="indefinite"
                          path={mainPath}
                        />
                      </circle>
                      <circle r={2.3} fill={strokeColor} filter="url(#photonGlow)">
                        <animateMotion
                          dur={edge.edge_type === 'mainline' ? '1.35s' : '1.65s'}
                          begin="0.65s"
                          repeatCount="indefinite"
                          path={mainPath}
                        />
                      </circle>
                    </>
                  )}
                </g>
              );
            })}

            {/* Expanding Shockwave Ripples on click / replay */}
            {ripples.map((r) => (
              <g key={r.id}>
                <circle
                  cx={r.x}
                  cy={r.y}
                  r={18}
                  fill="none"
                  stroke={r.color}
                  className="nexus-ripple"
                />
                <circle
                  cx={r.x}
                  cy={r.y}
                  r={12}
                  fill="none"
                  stroke={cfg.isLight ? r.color : '#ffffff'}
                  className="nexus-ripple"
                  style={{ animationDelay: '90ms' }}
                />
              </g>
            ))}

            {/* Leader Stems & Interactive Nexus Progress Orbs directly ON the flowing strands */}
            {timeline.nodes.map((node) => {
              const p = layout.pos.get(node.id);
              if (!p) return null;
              const col = branchColorMap.get(node.branch) || cfg.accent;
              const isHighlighted = !lineageSet || lineageSet.has(node.id);
              const isHovered = hoveredId === node.id;
              const isScanning = playingStep === node.step;
              const isFutureReplay = playingStep !== null && node.step > playingStep;
              const stemEndY = p.cardAbove ? p.y - STEM_LEN : p.y + STEM_LEN;

              const radius = isHovered || isScanning ? 17.5 : 15;
              const circumference = 2 * Math.PI * radius;
              const dashOffset =
                circumference * (1 - Math.min(100, Math.max(0, node.progress.percent)) / 100);
              const orbDelay = `${node.step * 110}ms`;

              return (
                <g
                  key={`orb-${node.id}`}
                  data-interactive="true"
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => {
                    spawnRipple(p.x, p.y, col);
                    onSelectGoal(node.id);
                  }}
                  opacity={isFutureReplay ? 0.16 : isHighlighted ? 1 : 0.2}
                  className="transition-opacity duration-300 pointer-events-auto cursor-pointer"
                >
                  {/* Delicate vertical stem connecting strand orb to floating card (energizes on hover!) */}
                  <line
                    x1={p.x}
                    y1={p.cardAbove ? p.y - radius - 2 : p.y + radius + 2}
                    x2={p.x}
                    y2={stemEndY}
                    stroke={col}
                    strokeWidth={isHovered || isScanning ? 2.2 : 1.2}
                    strokeOpacity={isHovered || isScanning ? 0.95 : 0.55}
                    strokeDasharray={isHovered || isScanning ? '4 4' : '2 3'}
                    className={isHovered || isScanning ? 'timeline-stem-active' : undefined}
                  />
                  <circle
                    cx={p.x}
                    cy={stemEndY}
                    r={isHovered || isScanning ? 3.5 : 2.5}
                    fill={col}
                    filter={isHovered ? 'url(#photonGlow)' : undefined}
                  />

                  <g className="timeline-orb-enter" style={{ animationDelay: orbDelay }}>
                    {/* Pulsing halo for active or fork/merge Nexus points */}
                    {(node.status === 'active' ||
                      node.topology_role === 'fork' ||
                      node.topology_role === 'merge' ||
                      isHovered ||
                      isScanning) && (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={isHovered || isScanning ? 26 : 22}
                        fill="none"
                        stroke={col}
                        strokeWidth={isHovered || isScanning ? 1.8 : 1.2}
                        className="nexus-pulse"
                      />
                    )}

                    {/* Rotating orbital reticle ring on hover, scan, or merge/fork */}
                    {(isHovered ||
                      isScanning ||
                      node.topology_role === 'merge' ||
                      node.topology_role === 'fork') && (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={isHovered || isScanning ? 22 : 19}
                        fill="none"
                        stroke={col}
                        strokeWidth={isHovered || isScanning ? 1.4 : 0.9}
                        strokeOpacity={isHovered || isScanning ? 0.85 : 0.42}
                        strokeDasharray={node.topology_role === 'merge' ? '6 5 2 5' : '4 6'}
                        className={
                          node.topology_role === 'merge' ? 'nexus-orbit-reverse' : 'nexus-orbit'
                        }
                      />
                    )}

                    {/* Dark core backdrop so orb pops cleanly over glowing strands */}
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={radius}
                      fill={cfg.rootBg}
                      stroke={isHovered || isScanning ? col : cfg.borderStrong}
                      strokeWidth={isHovered || isScanning ? 2 : 1.5}
                      className="transition-all duration-200"
                    />

                    {/* Progress ring SVG arc */}
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={radius}
                      fill="none"
                      stroke={node.progress.percent >= 100 ? cfg.success : col}
                      strokeWidth={isHovered || isScanning ? 3.2 : 2.8}
                      strokeDasharray={circumference}
                      strokeDashoffset={dashOffset}
                      strokeLinecap="round"
                      transform={`rotate(-90 ${p.x} ${p.y})`}
                      className="transition-all duration-500"
                    />

                    {/* Inner glowing Nexus core */}
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={isHovered || isScanning ? 6.8 : 5.5}
                      fill={node.progress.percent >= 100 ? cfg.success : col}
                      filter="url(#sacredGlow)"
                      className="transition-all duration-200"
                    />
                  </g>
                </g>
              );
            })}
          </svg>

          {/* Floating Crisp Goal Cards anchored cleanly above/below each Nexus Orb */}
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

          {timeline.nodes.map((node) => {
            const p = layout.pos.get(node.id);
            if (!p) return null;
            const col = branchColorMap.get(node.branch) || cfg.accent;
            const isHighlighted = !lineageSet || lineageSet.has(node.id);
            const isHovered = hoveredId === node.id;
            const isScanning = playingStep === node.step;
            const isFutureReplay = playingStep !== null && node.step > playingStep;

            const cardLeft = p.x - CARD_W / 2;
            const cardTop = p.cardAbove
              ? p.y - STEM_LEN - CARD_H
              : p.y + STEM_LEN;

            const liftY = isHovered || isScanning ? (p.cardAbove ? -5 : 5) : 0;

            return (
              <div
                key={node.id}
                data-interactive="true"
                onMouseEnter={() => setHoveredId(node.id)}
                onMouseLeave={() => setHoveredId(null)}
                className={`absolute ${
                  p.cardAbove ? 'timeline-card-enter-up' : 'timeline-card-enter-down'
                }`}
                style={{
                  left: cardLeft,
                  top: cardTop,
                  width: CARD_W,
                  height: CARD_H,
                  animationDelay: `${node.step * 110 + 70}ms`,
                  zIndex: isHovered || isScanning ? 20 : 1,
                }}
              >
                <div
                  className="w-full h-full border flex flex-col overflow-hidden transition-all duration-250 ease-out"
                  style={{
                    transform: `translateY(${liftY}px) scale(${isHovered || isScanning ? 1.025 : 1})`,
                    backgroundColor: isHovered || isScanning ? cfg.cardHoverBg : cfg.cardBg,
                    borderColor: isHovered || isScanning ? col : cfg.border,
                    opacity: isFutureReplay ? 0.18 : isHighlighted ? 1 : 0.24,
                    boxShadow:
                      isHovered || isScanning
                        ? cfg.isLight
                          ? `0 12px 28px rgba(17,17,20,0.14), 0 0 0 1px ${col}77`
                          : `0 14px 36px rgba(0,0,0,0.62), 0 0 18px ${col}33, 0 0 0 1px ${col}66`
                        : cfg.isLight
                        ? '0 2px 10px rgba(17,17,20,0.06)'
                        : '0 4px 18px rgba(0,0,0,0.35)',
                  }}
                >
                  {/* Animated progress hairline along top edge */}
                  <div className="h-[2px] w-full shrink-0" style={{ backgroundColor: `${col}22` }}>
                    <div
                      className="h-full transition-all duration-700 ease-out"
                      style={{
                        width: `${Math.min(100, node.progress.percent)}%`,
                        backgroundColor: node.progress.percent >= 100 ? cfg.success : col,
                        boxShadow: isHovered || isScanning ? `0 0 8px ${col}` : undefined,
                      }}
                    />
                  </div>

                  {/* Header */}
                  <div
                    className="px-2.5 py-1.5 flex items-center justify-between gap-1.5 border-b text-[10.5px]"
                    style={{ borderColor: cfg.border, backgroundColor: cfg.panelBgAlt }}
                  >
                    <div className="flex items-center gap-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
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
                        onClick={() => {
                          spawnRipple(p.x, p.y, col);
                          onCreateGoal(node.id);
                        }}
                        title={t('branchGoalTip')}
                        className="px-1 border text-[9px] font-bold hover:bg-white/10 cursor-pointer transition-transform active:scale-90"
                        style={{ borderColor: `${col}66`, color: col }}
                      >
                        +G
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          spawnRipple(p.x, p.y, col);
                          onCreateTask(node.id);
                        }}
                        title={t('branchTaskTip')}
                        className="px-1 border text-[9px] font-bold hover:bg-white/10 cursor-pointer transition-transform active:scale-90"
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
                  <div className="flex-1 overflow-y-auto px-2 py-0.5 space-y-0.5">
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
                            className="group/tk w-full text-left flex items-center gap-1.5 px-1.5 py-0.5 text-[11px] hover:bg-white/8 transition-all duration-150 hover:translate-x-0.5 cursor-pointer"
                            style={{ color: cfg.textPrimary, paddingLeft: 6 + indent }}
                          >
                            {(tk.depth || 0) > 0 && (
                              <span className="opacity-45 text-[9.5px] shrink-0">└</span>
                            )}
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0 transition-transform duration-150 group-hover/tk:scale-125"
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
                                className="w-3 h-3 shrink-0 animate-pulse"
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
