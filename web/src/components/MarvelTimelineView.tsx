import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GripHorizontal,
  Maximize2,
  Plus,
  Sparkles,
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

interface SpringBody {
  dx: number;
  dy: number;
  vx: number;
  vy: number;
}

interface WireTwang {
  amp: number; // Perpendicular high-frequency vibration amplitude in px (wire-only, never jelly on card)
  phase: number;
}

interface EdgeLiveStress {
  dL: number;
  tension: number;
  stressNorm: number; // >0 taut [0..1], <0 relaxed [-1..0]
  twang: number;
}

interface RestEdge {
  id: string;
  fromId: string;
  toId: string;
  L0: number;
  u0x: number;
  u0y: number;
  baseT0: number;
}

const STEP_GAP = 344;
const PAD_LEFT = 212;
const LANE_BAND = 214;
const CARD_W = 248;
const CARD_H = 148;
const STEM_LEN = 26;

// Mode A — Pre-tensioned piano-wire anisotropic steel-cable physics:
// Unilateral (tension-only) per-edge forces + virtual-hand equilibrium -> real directional stress contrast!
const REF_EDGE_LEN = 180;
const PRE_TENSION = 3400;   // High baseline piano-wire tension (scaled by L0 / REF_EDGE_LEN)
const K_AXIAL = 1250;       // Stiff axial steel modulus
const K_HARD = 140;         // Rapid quadratic wall on positive stretch
const C_AXIAL = 22;         // Axial viscous damper along cable axis
const K_ANCHOR = 220;       // Light structural track anchor
const C_NODE = 46;          // Near-critical node damping (crisp lock-in, zero jelly)
const K_HAND = 170;         // Virtual-hand spring stiffness so user physically feels directional resistance
const MAX_HAND_DIST = 82;   // Soft-saturated hand pull reach
const SLACK_BOW_SCALE = 0.25; // Restrained Mode A compression (taut & crisp, never floppy)
const TWANG_FREQ = 340;     // ~54 Hz ultra-crisp metallic wire hum
const TWANG_DECAY = 21;     // Fast ~150ms metallic ring-down
const TWANG_GAIN = 0.00055;
const MAX_TWANG = 3.4;

function saturateHand(dx: number, dy: number, maxDist: number): { hx: number; hy: number } {
  const d = Math.hypot(dx, dy);
  if (d < 1e-4) return { hx: 0, hy: 0 };
  const scaled = maxDist * Math.tanh(d / maxDist);
  return { hx: (dx / d) * scaled, hy: (dy / d) * scaled };
}

/** Deterministic small signed hash in [-1, 1] for breaking mechanical symmetry cleanly */
function hashUnit(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 500 - 1;
}

interface CubicSeg {
  x0: number;
  y0: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  x1: number;
  y1: number;
}

function evalCubic(seg: CubicSeg, t: number): { x: number; y: number; tx: number; ty: number } {
  const u = 1 - t;
  const x =
    u * u * u * seg.x0 +
    3 * u * u * t * seg.cx1 +
    3 * u * t * t * seg.cx2 +
    t * t * t * seg.x1;
  const y =
    u * u * u * seg.y0 +
    3 * u * u * t * seg.cy1 +
    3 * u * t * t * seg.cy2 +
    t * t * t * seg.y1;
  const dtx =
    3 * u * u * (seg.cx1 - seg.x0) +
    6 * u * t * (seg.cx2 - seg.cx1) +
    3 * t * t * (seg.x1 - seg.cx2);
  const dty =
    3 * u * u * (seg.cy1 - seg.y0) +
    6 * u * t * (seg.cy2 - seg.cy1) +
    3 * t * t * (seg.y1 - seg.cy2);
  const len = Math.max(1e-4, Math.hypot(dtx, dty));
  return { x, y, tx: dtx / len, ty: dty / len };
}

function evalSpline2(
  s1: CubicSeg,
  s2: CubicSeg,
  t: number
): { x: number; y: number; tx: number; ty: number } {
  if (t <= 0.5) return evalCubic(s1, t * 2);
  return evalCubic(s2, (t - 0.5) * 2);
}

function pointsToSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length < 2) return '';
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  const last = pts.length - 1;
  for (let i = 0; i < last; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(last, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

interface ArtisticEdgeGeom {
  mainPath: string;
  filaments: Array<{ d: string; width: number; opacityFactor: number }>;
  tendrils: Array<{ d: string; tipX: number; tipY: number; opacity: number }>;
}

/**
 * Generates rich, seeded artistic branch silhouettes (5 distinct C1-smooth 2-segment archetypes),
 * varied companion braided/resonance filaments, and delicate organic micro-tendrils —
 * all dynamically straightening under Mode A piano-wire tension and vibrating along the true normal!
 */
function buildArtisticEdgeGeometry(
  edgeId: string,
  edgeType: string,
  sameLane: boolean,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  artSeed: number,
  taut: number,
  slack: number,
  dL: number,
  twang: number
): ArtisticEdgeGeom {
  const rx = x1 - x0;
  const ry = y1 - y0;
  const L = Math.max(24, Math.hypot(rx, ry));
  const ux = rx / L;
  const uy = ry / L;
  // True perpendicular normal vector (ny >= 0 when rx >= 0)
  const nx = -uy;
  const ny = ux;
  const hx = rx >= 0 ? 1 : -1;
  // +awaySign * (nx, ny) always points toward the destination branch side (vertically away from main)
  const awaySign = ry < 0 ? -1 : 1;

  const h1 = hashUnit(`${artSeed}:a1:${edgeId}`);
  const h2 = hashUnit(`${artSeed}:a2:${edgeId}`);
  const h3 = hashUnit(`${artSeed}:a3:${edgeId}`);
  const h4 = hashUnit(`${artSeed}:a4:${edgeId}`);
  const h5 = hashUnit(`${artSeed}:a5:${edgeId}`);

  // Under positive tension: artistic silhouette smoothly straightens into a taut piano wire
  const curveFlatten = 1 - taut * 0.76;
  const extraSag = slack * Math.max(0, -dL) * SLACK_BOW_SCALE;
  const sagDirX = edgeType === 'mainline' ? 0 : nx * awaySign;
  const sagDirY = edgeType === 'mainline' ? 1 : ny * awaySign;

  let s1: CubicSeg;
  let s2: CubicSeg;

  if (edgeType === 'mainline' || sameLane) {
    // Authoritative Sacred Timeline spine with subtle organic wave & asymmetric camber
    const tMid = 0.44 + (h2 + 1) * 0.06;
    const camber = h1 * (edgeType === 'mainline' ? 11 : 15) * curveFlatten;
    const mx = x0 + rx * tMid + nx * (camber + twang) + sagDirX * extraSag;
    const my = y0 + ry * tMid + ny * (camber + twang) + sagDirY * extraSag;

    const tilt = h3 * 0.14 * curveFlatten;
    const tmx = ux * Math.cos(tilt) - uy * Math.sin(tilt);
    const tmy = ux * Math.sin(tilt) + uy * Math.cos(tilt);
    const hIn = L * tMid * 0.38;
    const hOut = L * (1 - tMid) * 0.38;

    s1 = {
      x0,
      y0,
      cx1: x0 + rx * tMid * 0.42,
      cy1: y0 + ry * tMid * 0.42 + h4 * 6 * curveFlatten + ny * twang * 0.45,
      cx2: mx - tmx * hIn,
      cy2: my - tmy * hIn,
      x1: mx,
      y1: my,
    };
    s2 = {
      x0: mx,
      y0: my,
      cx1: mx + tmx * hOut,
      cy1: my + tmy * hOut,
      cx2: x1 - rx * (1 - tMid) * 0.42,
      cy2: y1 - ry * (1 - tMid) * 0.42 - h4 * 6 * curveFlatten - ny * twang * 0.4,
      x1,
      y1,
    };
  } else {
    // 5 genuinely distinct artistic branch archetypes (no uniform repetitive S-curves!)
    const archetype = Math.floor(((h1 + 1) * 0.5) * 5) % 5;
    const isMerge = edgeType === 'branch_merge';
    // Mirror peel/surge bias slightly for merges so inflows feel as varied as outflows
    const dir = isMerge ? -awaySign : awaySign;

    let tMid = 0.5;
    let nMid = 0;
    let startTanX = hx;
    let startTanY = 0;
    let startLen = L * 0.22;
    let endTanX = hx;
    let endTanY = 0;
    let endLen = L * 0.22;
    let midTiltRad = 0;
    let midHandleIn = L * 0.18;
    let midHandleOut = L * 0.18;

    if (archetype === 0) {
      // 0: TVA Long Peel-Off — hugs origin rail past midpoint, then peels dramatically into branch
      tMid = (isMerge ? 0.44 : 0.56) + h2 * 0.07;
      nMid = -dir * (24 + Math.abs(h3) * 22);
      startLen = L * (isMerge ? 0.18 : 0.28);
      endLen = L * (isMerge ? 0.28 : 0.18);
      midTiltRad = -dir * (0.12 + Math.abs(h4) * 0.14);
      midHandleIn = L * 0.19;
      midHandleOut = L * 0.17;
    } else if (archetype === 1) {
      // 1: Early Surge Arch — lifts swiftly into a lofty sculptural suspension arch, then glides level
      tMid = (isMerge ? 0.62 : 0.37) + h2 * 0.06;
      nMid = dir * (26 + Math.abs(h3) * 24);
      startTanX = ux * 0.65 + hx * 0.35;
      startTanY = uy * 0.85;
      startLen = L * 0.2;
      endLen = L * 0.28;
      midTiltRad = dir * (0.14 + Math.abs(h4) * 0.12);
      midHandleIn = L * 0.17;
      midHandleOut = L * 0.22;
    } else if (archetype === 2) {
      // 2: Sinuous Double-Wave — calligraphic double inflection like organic river/vine motion
      tMid = 0.49 + h2 * 0.08;
      nMid = h3 * 18;
      startTanX = hx;
      startTanY = -awaySign * 0.24;
      startLen = L * 0.24;
      endTanX = hx;
      endTanY = -awaySign * 0.2;
      endLen = L * 0.24;
      midTiltRad = (h4 >= 0 ? 1 : -1) * (0.34 + Math.abs(h5) * 0.14);
      midHandleIn = L * 0.17;
      midHandleOut = L * 0.17;
    } else if (archetype === 3) {
      // 3: Taut Sculptural Whip — sleek, fast diagonal ribbon with tight crisp shoulder
      tMid = 0.46 + h2 * 0.1;
      nMid = (h3 >= 0 ? 1 : -1) * (10 + Math.abs(h4) * 12);
      startTanX = ux * 0.72 + hx * 0.28;
      startTanY = uy * 0.72;
      startLen = L * 0.18;
      endTanX = ux * 0.72 + hx * 0.28;
      endTanY = uy * 0.72;
      endLen = L * 0.18;
      midTiltRad = h5 * 0.1;
      midHandleIn = L * 0.15;
      midHandleOut = L * 0.15;
    } else {
      // 4: Counter-Dip Sweeping Cradle — subtle calligraphic counter-dip wind-up before sweeping wide
      tMid = 0.55 + h2 * 0.07;
      nMid = -dir * (14 + Math.abs(h3) * 18);
      startTanX = hx * 0.92;
      startTanY = -awaySign * (0.32 + Math.abs(h4) * 0.14);
      startLen = L * 0.25;
      endTanX = hx;
      endTanY = awaySign * 0.12;
      endLen = L * 0.24;
      midTiltRad = -dir * 0.18;
      midHandleIn = L * 0.2;
      midHandleOut = L * 0.19;
    }

    // Normalize tangents and blend smoothly toward straight chord tangent as cable pulls taut!
    const sNorm = Math.max(1e-4, Math.hypot(startTanX, startTanY));
    const stx = (startTanX / sNorm) * curveFlatten + ux * (1 - curveFlatten);
    const sty = (startTanY / sNorm) * curveFlatten + uy * (1 - curveFlatten);

    const eNorm = Math.max(1e-4, Math.hypot(endTanX, endTanY));
    const etx = (endTanX / eNorm) * curveFlatten + ux * (1 - curveFlatten);
    const ety = (endTanY / eNorm) * curveFlatten + uy * (1 - curveFlatten);

    const effTilt = midTiltRad * curveFlatten;
    const tmx = ux * Math.cos(effTilt) - uy * Math.sin(effTilt);
    const tmy = ux * Math.sin(effTilt) + uy * Math.cos(effTilt);

    const mx = x0 + rx * tMid + nx * (nMid * curveFlatten + twang) + sagDirX * extraSag;
    const my = y0 + ry * tMid + ny * (nMid * curveFlatten + twang) + sagDirY * extraSag;

    const effStartLen = startLen * (0.62 + 0.38 * curveFlatten);
    const effEndLen = endLen * (0.62 + 0.38 * curveFlatten);
    const effMidIn = midHandleIn * (0.65 + 0.35 * curveFlatten);
    const effMidOut = midHandleOut * (0.65 + 0.35 * curveFlatten);

    s1 = {
      x0,
      y0,
      cx1: x0 + stx * effStartLen + nx * twang * 0.35,
      cy1: y0 + sty * effStartLen + ny * twang * 0.35,
      cx2: mx - tmx * effMidIn,
      cy2: my - tmy * effMidIn,
      x1: mx,
      y1: my,
    };
    s2 = {
      x0: mx,
      y0: my,
      cx1: mx + tmx * effMidOut,
      cy1: my + tmy * effMidOut,
      cx2: x1 - etx * effEndLen - nx * twang * 0.3,
      cy2: y1 - ety * effEndLen - ny * twang * 0.3,
      x1,
      y1,
    };
  }

  const mainPath =
    `M ${s1.x0.toFixed(1)} ${s1.y0.toFixed(1)} ` +
    `C ${s1.cx1.toFixed(1)} ${s1.cy1.toFixed(1)}, ${s1.cx2.toFixed(1)} ${s1.cy2.toFixed(1)}, ${s1.x1.toFixed(1)} ${s1.y1.toFixed(1)} ` +
    `C ${s2.cx1.toFixed(1)} ${s2.cy1.toFixed(1)}, ${s2.cx2.toFixed(1)} ${s2.cy2.toFixed(1)}, ${s2.x1.toFixed(1)} ${s2.y1.toFixed(1)}`;

  // Varied companion filament patterns per edge (braided helix / eccentric overtone / twin asymmetric strands)
  const filaments: ArtisticEdgeGeom['filaments'] = [];
  const filamentStyle = Math.floor(((h4 + 1) * 0.5) * 3) % 3;
  const tighten = 1 - taut * 0.64;
  const slackExpand = 1 + slack * 0.35;
  const samples = 8;

  const sampleFilament = (
    offsetAt: (u: number) => number,
    width: number,
    opacityFactor: number
  ) => {
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const pt = evalSpline2(s1, s2, u);
      const env = Math.sin(Math.PI * u); // Zero at endpoints so filaments emerge cleanly from orbs
      const off = offsetAt(u) * env * tighten * slackExpand + twang * 1.35 * env;
      // Local curve normal (-ty, tx)
      pts.push({ x: pt.x - pt.ty * off, y: pt.y + pt.tx * off });
    }
    filaments.push({ d: pointsToSmoothPath(pts), width, opacityFactor });
  };

  const baseAmp = sameLane ? 6.5 : 10.5;
  const sign = h2 >= 0 ? 1 : -1;

  if (filamentStyle === 0) {
    // Style 0: Braided double-helix steel weave crossing the core 1.5–2.2 times
    const cycles = 1.4 + Math.abs(h5) * 0.9;
    const phase = h3 * Math.PI;
    sampleFilament(
      (u) => sign * baseAmp * Math.sin(u * Math.PI * 2 * cycles + phase),
      1.05,
      1.0
    );
  } else if (filamentStyle === 1) {
    // Style 1: Eccentric harmonic hairline drifting gracefully along one side of the curve belly
    const drift = sign * (baseAmp * (1.1 + Math.abs(h3) * 0.65));
    sampleFilament((u) => drift * (0.65 + 0.35 * Math.sin(u * Math.PI * 1.5 + h5)), 0.95, 0.88);
  } else {
    // Style 2: Twin asymmetric delicate strands (counter-woven)
    const c1 = 1.1 + Math.abs(h3) * 0.6;
    sampleFilament(
      (u) => sign * (baseAmp * 0.9) * Math.sin(u * Math.PI * 2 * c1 + h5),
      0.9,
      0.95
    );
    sampleFilament(
      (u) => -sign * (baseAmp * 1.15) * (0.5 + 0.5 * Math.cos(u * Math.PI * 1.4 - h2)),
      0.75,
      0.65
    );
  }

  // Delicate tapered organic micro-tendrils on branch edges (0–2 fine temporal wisps sprouting off curve)
  const tendrils: ArtisticEdgeGeom['tendrils'] = [];
  if (edgeType !== 'mainline' && L > 130) {
    const tendrilCount = h5 > 0.32 ? 2 : h5 > -0.42 ? 1 : 0;
    for (let k = 0; k < tendrilCount; k++) {
      const th1 = hashUnit(`${artSeed}:t1:${k}:${edgeId}`);
      const th2 = hashUnit(`${artSeed}:t2:${k}:${edgeId}`);
      const th3 = hashUnit(`${artSeed}:t3:${k}:${edgeId}`);
      const tPos = k === 0 ? 0.28 + ((th1 + 1) * 0.5) * 0.28 : 0.54 + ((th1 + 1) * 0.5) * 0.22;
      const origin = evalSpline2(s1, s2, tPos);

      const tLen = (26 + ((th2 + 1) * 0.5) * 32) * (0.85 + 0.15 * curveFlatten);
      const curlSign = th3 >= 0 ? 1 : -1;
      const curlAmt = (11 + Math.abs(th1) * 14) * curlSign * (0.75 + 0.25 * curveFlatten);

      // Sprouts smoothly along curve tangent, then gently curls away along local normal
      const lnx = -origin.ty;
      const lny = origin.tx;
      const ctrlX = origin.x + origin.tx * (tLen * 0.52) + lnx * (curlAmt * 0.28);
      const ctrlY = origin.y + origin.ty * (tLen * 0.52) + lny * (curlAmt * 0.28);
      const tipX = origin.x + origin.tx * tLen + lnx * (curlAmt + twang * 0.65);
      const tipY = origin.y + origin.ty * tLen + lny * (curlAmt + twang * 0.65);

      tendrils.push({
        d: `M ${origin.x.toFixed(1)} ${origin.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)}, ${tipX.toFixed(1)} ${tipY.toFixed(1)}`,
        tipX,
        tipY,
        opacity: 0.34 + ((th2 + 1) * 0.5) * 0.2,
      });
    }
  }

  return { mainPath, filaments, tendrils };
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
  const [artSeed, setArtSeed] = useState(7);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [springState, setSpringState] = useState<Record<string, SpringBody>>({});
  const [edgeStressState, setEdgeStressState] = useState<Record<string, EdgeLiveStress>>({});

  const scrollRef = useRef<HTMLDivElement>(null);
  const bodiesRef = useRef<Map<string, SpringBody>>(new Map());
  const twangsRef = useRef<Map<string, WireTwang>>(new Map());
  const edgeLiveRef = useRef<Map<string, EdgeLiveStress>>(new Map());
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
    mouseDx: number;
    mouseDy: number;
    moved: boolean;
  } | null>(null);

  const branchColorMap = useMemo(() => {
    const m = new Map<string, string>();
    timeline.branches.forEach((b, idx) => {
      m.set(b.name, cfg.timelineColors[idx % cfg.timelineColors.length]);
    });
    return m;
  }, [timeline.branches, cfg.timelineColors]);

  // Organic non-uniform multiverse track layout:
  // Keeps collision-free tracks while introducing subtle deterministic asymmetry so arcs aren't rigidly identical
  const layout = useMemo(() => {
    const pos = new Map<string, { x: number; y: number; cardAbove: boolean }>();
    const slotUsed = new Map<string, number>();

    const maxLane = Math.max(...timeline.branches.map((b) => b.lane_index), 0);
    const upperTiers = Math.ceil(maxLane / 2);
    const lowerTiers = Math.floor(maxLane / 2);
    const topPad = 52 + CARD_H + STEM_LEN + 20;
    const mainY = topPad + upperTiers * LANE_BAND;

    const getLaneY = (laneIdx: number, branchName = ''): number => {
      if (laneIdx === 0) return mainY;
      // Organic per-branch vertical asymmetry (±14px) driven by artSeed so upper & lower tracks never feel mirrored
      const microY = Math.round(hashUnit(`${artSeed}:lane:${branchName}:${laneIdx}`) * 14);
      if (laneIdx % 2 === 1) {
        const tier = (laneIdx + 1) / 2;
        return mainY - tier * LANE_BAND + microY;
      }
      const tier = laneIdx / 2;
      return mainY + tier * LANE_BAND + microY;
    };

    const lane1Steps = new Set<number>();
    for (const n of timeline.nodes) {
      if (n.lane_index === 1) lane1Steps.add(n.step);
    }

    for (const node of timeline.nodes) {
      const key = `${node.step}:${node.lane_index}`;
      const dup = slotUsed.get(key) || 0;
      slotUsed.set(key, dup + 1);

      // Organic phase rhythm offset on non-origin nodes breaks mechanical column alignment
      const xJitter =
        node.step === 0
          ? 0
          : Math.round(hashUnit(`${artSeed}:x:${node.id}`) * (node.lane_index === 0 ? 15 : 28));
      const yJitter =
        node.lane_index === 0
          ? Math.round(hashUnit(`${artSeed}:ym:${node.id}`) * 6)
          : Math.round(hashUnit(`${artSeed}:yb:${node.id}`) * 14);

      const x = PAD_LEFT + node.step * STEP_GAP + dup * 88 + xJitter;
      const y = getLaneY(node.lane_index, node.branch) + yJitter;
      const cardAbove =
        node.lane_index === 0
          ? !lane1Steps.has(node.step)
          : node.lane_index % 2 === 1;

      pos.set(node.id, { x, y, cardAbove });
    }

    const totalSteps = Math.max(timeline.max_step + 1, 3);
    const deepestY = mainY + lowerTiers * LANE_BAND;
    const bottomExtra = lowerTiers > 0 || lane1Steps.size > 0 ? STEM_LEN + CARD_H + 64 : 116;

    return {
      pos,
      mainY,
      getLaneY,
      totalSteps,
      width: PAD_LEFT + (totalSteps - 1) * STEP_GAP + CARD_W / 2 + 140,
      height: deepestY + bottomExtra,
    };
  }, [timeline, artSeed]);

  // Rest-state edge geometry for true anisotropic cable tension & per-node edge lookup
  const { restEdges, restEdgesByNode } = useMemo(() => {
    const edges: RestEdge[] = [];
    const byNode = new Map<string, RestEdge[]>();
    for (const n of timeline.nodes) {
      byNode.set(n.id, []);
    }
    for (const e of timeline.edges) {
      const a = layout.pos.get(e.from_goal_id);
      const b = layout.pos.get(e.to_goal_id);
      if (!a || !b) continue;
      const rx = b.x - a.x;
      const ry = b.y - a.y;
      const L0 = Math.max(20, Math.hypot(rx, ry));
      // Scale pre-tension by L0/REF_EDGE_LEN so transverse stiffness T0/L0 stays uniform across all edge lengths
      const baseT0 = PRE_TENSION * Math.min(2.4, Math.max(0.75, L0 / REF_EDGE_LEN));
      const re: RestEdge = {
        id: e.id,
        fromId: e.from_goal_id,
        toId: e.to_goal_id,
        L0,
        u0x: rx / L0,
        u0y: ry / L0,
        baseT0,
      };
      edges.push(re);
      byNode.get(re.fromId)?.push(re);
      byNode.get(re.toId)?.push(re);
    }
    return { restEdges: edges, restEdgesByNode: byNode };
  }, [timeline.nodes, timeline.edges, layout.pos]);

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

  // Anisotropic pre-tensioned piano-wire physics + normal-axis metallic twang solver (0% idle CPU)
  const ensureSimRunning = useCallback(() => {
    if (simRafRef.current !== null) return;
    lastFrameRef.current = performance.now();

    const stepLoop = (now: number) => {
      const rawDt = Math.min(0.032, Math.max(0.002, (now - lastFrameRef.current) / 1000));
      lastFrameRef.current = now;

      const bodies = bodiesRef.current;
      const twangs = twangsRef.current;
      const edgeLive = edgeLiveRef.current;
      const dragged = dragTargetRef.current;

      // 8 sub-steps keep stiff axial cable modulus unconditionally rock-solid
      const subSteps = 8;
      const dt = rawDt / subSteps;

      for (let s = 0; s < subSteps; s++) {
        const forces = new Map<string, { fx: number; fy: number }>();
        bodies.forEach((b, id) => {
          forces.set(id, {
            fx: -K_ANCHOR * b.dx - C_NODE * b.vx,
            fy: -K_ANCHOR * b.dy - C_NODE * b.vy,
          });
        });

        // Virtual hand spring on dragged node -> equilibrium displacement directly reflects directional cable stiffness!
        if (dragged && dragged.moved) {
          const b = bodies.get(dragged.nodeId);
          const f = forces.get(dragged.nodeId);
          if (b && f) {
            const { hx, hy } = saturateHand(dragged.mouseDx, dragged.mouseDy, MAX_HAND_DIST);
            f.fx += K_HAND * (hx - b.dx);
            f.fy += K_HAND * (hy - b.dy);
          }
        }

        // Unilateral (tension-only!) anisotropic cable force per edge
        for (const e of restEdges) {
          const pa = layout.pos.get(e.fromId);
          const pb = layout.pos.get(e.toId);
          const ba = bodies.get(e.fromId);
          const bb = bodies.get(e.toId);
          const fa = forces.get(e.fromId);
          const fb = forces.get(e.toId);
          if (!pa || !pb || !ba || !bb || !fa || !fb) continue;

          const rx = pb.x + bb.dx - (pa.x + ba.dx);
          const ry = pb.y + bb.dy - (pa.y + ba.dy);
          const L = Math.max(12, Math.hypot(rx, ry));
          const ux = rx / L;
          const uy = ry / L;
          const dL = L - e.L0;

          const vAxial = (bb.vx - ba.vx) * ux + (bb.vy - ba.vy) * uy;

          // Piano-wire constitutive law: T >= 0 always (steel cable can pull, never push)
          let T = e.baseT0 + K_AXIAL * dL;
          if (dL > 0) {
            T += K_HARD * dL * dL;
          }
          if (T > 0) {
            T += C_AXIAL * vAxial;
          }
          T = Math.max(0, T);

          // Subtract rest pre-tension vector so rest state has exact zero net drift
          const fxA = T * ux - e.baseT0 * e.u0x;
          const fyA = T * uy - e.baseT0 * e.u0y;

          fa.fx += fxA;
          fa.fy += fyA;
          fb.fx -= fxA;
          fb.fy -= fyA;

          if (s === subSteps - 1) {
            const stressNorm =
              T >= e.baseT0
                ? Math.min(1, (T - e.baseT0) / 4800)
                : -Math.min(1, (e.baseT0 - T) / Math.max(1, e.baseT0));
            const prev = edgeLive.get(e.id);
            edgeLive.set(e.id, {
              dL,
              tension: T,
              stressNorm,
              twang: prev?.twang || 0,
            });
          }
        }

        // Symplectic Euler integration
        bodies.forEach((b, id) => {
          const f = forces.get(id);
          if (!f) return;
          b.vx += f.fx * dt;
          b.vy += f.fy * dt;
          b.dx += b.vx * dt;
          b.dy += b.vy * dt;
        });
      }

      // Advance per-edge perpendicular high-frequency metallic wire hum (~54 Hz, ~150ms decay)
      let maxTwang = 0;
      const decay = Math.exp(-TWANG_DECAY * rawDt);
      twangs.forEach((tw, edgeId) => {
        tw.amp *= decay;
        tw.phase += rawDt * TWANG_FREQ;
        if (tw.amp < 0.05) {
          twangs.delete(edgeId);
          const live = edgeLive.get(edgeId);
          if (live) live.twang = 0;
        } else {
          if (tw.amp > maxTwang) maxTwang = tw.amp;
          const val = Math.sin(tw.phase) * tw.amp;
          const live = edgeLive.get(edgeId);
          if (live) {
            live.twang = val;
          } else {
            edgeLive.set(edgeId, { dL: 0, tension: PRE_TENSION, stressNorm: 0, twang: val });
          }
        }
      });

      let maxEnergy = 0;
      const nextSnap: Record<string, SpringBody> = {};
      bodies.forEach((b, id) => {
        const energy = Math.abs(b.dx) + Math.abs(b.dy) + (Math.abs(b.vx) + Math.abs(b.vy)) * 0.015;
        if (energy > maxEnergy) maxEnergy = energy;
        if (Math.abs(b.dx) > 0.03 || Math.abs(b.dy) > 0.03 || Math.abs(b.vx) > 0.5 || Math.abs(b.vy) > 0.5) {
          nextSnap[id] = { dx: b.dx, dy: b.dy, vx: b.vx, vy: b.vy };
        }
      });

      if (!dragged && maxEnergy < 0.05 && maxTwang < 0.05) {
        bodies.forEach((b) => {
          b.dx = 0;
          b.dy = 0;
          b.vx = 0;
          b.vy = 0;
        });
        twangs.clear();
        edgeLive.clear();
        setSpringState({});
        setEdgeStressState({});
        simRafRef.current = null;
        return;
      }

      const nextEdges: Record<string, EdgeLiveStress> = {};
      edgeLive.forEach((val, eid) => {
        if (Math.abs(val.stressNorm) > 0.01 || Math.abs(val.twang) > 0.04) {
          nextEdges[eid] = { ...val };
        }
      });

      setSpringState(nextSnap);
      setEdgeStressState(nextEdges);
      simRafRef.current = window.requestAnimationFrame(stepLoop);
    };

    simRafRef.current = window.requestAnimationFrame(stepLoop);
  }, [restEdges, layout.pos]);

  useEffect(() => {
    return () => {
      if (simRafRef.current !== null) {
        window.cancelAnimationFrame(simRafRef.current);
        simRafRef.current = null;
      }
    };
  }, []);

  // Live coordinates + normalized tension [0..1]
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
      }
    >();
    layout.pos.forEach((p, id) => {
      const b = springState[id];
      const dx = b?.dx || 0;
      const dy = b?.dy || 0;
      const dist = Math.hypot(dx, dy);
      m.set(id, {
        x: p.x + dx,
        y: p.y + dy,
        baseX: p.x,
        baseY: p.y,
        cardAbove: p.cardAbove,
        tension: Math.min(1, dist / 26),
      });
    });
    return m;
  }, [layout.pos, springState]);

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

  // Window pointer tracking for virtual-hand force-equilibrium dragging
  useEffect(() => {
    if (!draggingNodeId) return;

    const onWindowMove = (e: MouseEvent) => {
      const dtgt = dragTargetRef.current;
      if (!dtgt) return;
      const rawX = e.clientX - dtgt.startClientX;
      const rawY = e.clientY - dtgt.startClientY;
      if (!dtgt.moved && Math.abs(rawX) < 3 && Math.abs(rawY) < 3) return;
      dtgt.moved = true;
      dtgt.mouseDx = rawX / zoom;
      dtgt.mouseDy = rawY / zoom;
      ensureSimRunning();
    };

    const onWindowUp = () => {
      const dtgt = dragTargetRef.current;
      const wasMoved = Boolean(dtgt?.moved);
      const releasedId = dtgt?.nodeId;
      dragTargetRef.current = null;
      setDraggingNodeId(null);

      if (wasMoved && releasedId) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);

        const b = bodiesRef.current.get(releasedId);
        if (b) {
          // Excite normal-axis high-freq twang ONLY on edges that were actually loaded/plucked!
          const connected = restEdgesByNode.get(releasedId) || [];
          for (const e of connected) {
            const live = edgeLiveRef.current.get(e.id);
            const curTension = live ? live.tension : e.baseT0;
            const excessTension = curTension - e.baseT0;
            // Perpendicular displacement component so transverse pluck rings sharpest
            const nx = -e.u0y;
            const ny = e.u0x;
            const transversePull = Math.abs(b.dx * nx + b.dy * ny);

            if (excessTension > 60 || (curTension > e.baseT0 * 0.65 && transversePull > 4)) {
              const amp = Math.min(
                MAX_TWANG,
                Math.max(0, excessTension) * TWANG_GAIN + transversePull * 0.085
              );
              if (amp > 0.2) {
                const existing = twangsRef.current.get(e.id);
                twangsRef.current.set(e.id, {
                  amp: Math.max(existing?.amp || 0, amp),
                  phase: 0,
                });
              }
            }
          }
          // Crisp snap-back without slingshot velocity boost
          b.vx *= 0.25;
          b.vy *= 0.25;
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
  }, [draggingNodeId, zoom, ensureSimRunning, restEdgesByNode]);

  const startNodeDrag = (e: React.MouseEvent, nodeId: string) => {
    if (e.button !== 0) return;
    if ((e.target as Element | null)?.closest?.('button, [data-no-drag="true"]')) return;
    e.stopPropagation();
    const cur = bodiesRef.current.get(nodeId) || { dx: 0, dy: 0, vx: 0, vy: 0 };
    dragTargetRef.current = {
      nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      mouseDx: cur.dx,
      mouseDy: cur.dy,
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
        const y = layout.getLaneY(laneIndex, branchName);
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

          <button
            type="button"
            onClick={() => setArtSeed((s) => s + 1)}
            title={t('timelineReseedTip')}
            className="inline-flex items-center gap-1 px-2 py-1 border text-[11px] cursor-pointer hover:brightness-125 transition-colors"
            style={{
              borderColor: cfg.border,
              backgroundColor: cfg.rootBg,
              color: cfg.textSecondary,
            }}
          >
            <Sparkles className="w-3 h-3" style={{ color: cfg.accent }} />
            <span className="hidden sm:inline">{t('timelineReseedArt')}</span>
          </button>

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
            const trackY = layout.getLaneY(br.lane_index, br.name);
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

          {/* 60FPS ORGANIC ASYMMETRIC STEEL-CABLE SVG LAYER */}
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
                  const ty = layout.getLaneY(b.lane_index, b.name);
                  const col = branchColorMap.get(b.name) || cfg.accent;
                  return (
                    <line
                      key={`guide-${b.name}`}
                      x1={PAD_LEFT - 45}
                      y1={ty}
                      x2={layout.width - 40}
                      y2={ty}
                      stroke={col}
                      strokeOpacity={focusedBranch === b.name ? 0.42 : 0.12}
                      strokeWidth={focusedBranch === b.name ? 1.6 : 1}
                      strokeDasharray="4 9"
                    />
                  );
                })}
              <line
                x1={PAD_LEFT - 70}
                y1={layout.mainY}
                x2={layout.width - 50}
                y2={layout.mainY}
                stroke="url(#spineFade)"
                strokeWidth={11}
                strokeOpacity={0.2}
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
                d={buildWavePath(PAD_LEFT - 50, layout.width - 60, layout.mainY, 6, 235)}
                fill="none"
                stroke={mainColor}
                strokeOpacity={0.16}
                strokeWidth={1}
              />
              <path
                d={buildWavePath(PAD_LEFT - 50, layout.width - 60, layout.mainY, -5, 290)}
                fill="none"
                stroke={cfg.accent}
                strokeOpacity={0.14}
                strokeWidth={1}
              />
            </g>

            {/* Sculptural Procedural Piano-Wire Steel Cables (5 distinct artistic branch archetypes + varied filaments + organic micro-tendrils) */}
            {timeline.edges.map((edge) => {
              const from = livePos.get(edge.from_goal_id);
              const to = livePos.get(edge.to_goal_id);
              if (!from || !to) return null;

              const stress = edgeStressState[edge.id];
              const stressNorm = stress?.stressNorm || 0;
              const dL = stress?.dL || 0;
              const twang = stress?.twang || 0;
              const taut = Math.max(0, stressNorm);   // [0..1] positive stretch
              const slack = Math.max(0, -stressNorm); // [0..1] restrained compression relief

              const geom = buildArtisticEdgeGeometry(
                edge.id,
                edge.edge_type,
                edge.from_lane === edge.to_lane,
                from.x,
                from.y,
                to.x,
                to.y,
                artSeed,
                taut,
                slack,
                dL,
                twang
              );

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
              const isStrained = taut > 0.08 || Math.abs(twang) > 0.15;

              return (
                <g
                  key={edge.id}
                  opacity={isHighlighted ? 1 : 0.16}
                  className="transition-opacity duration-200"
                >
                  {/* Soft vector underlay aura — brightens strictly on taut edges, dims on relaxed edges */}
                  <path
                    d={geom.mainPath}
                    fill="none"
                    stroke={taut > 0.25 ? (cfg.isLight ? strokeColor : '#ffffff') : strokeColor}
                    strokeWidth={8 + taut * 6}
                    strokeOpacity={Math.max(0.02, 0.09 + taut * 0.22 - slack * 0.06 + (isLineageActive ? 0.05 : 0))}
                    strokeLinecap="round"
                  />
                  {/* Delicate organic micro-tendrils sprouting off branch curves */}
                  {geom.tendrils.map((tr, ti) => (
                    <g key={`tr-${ti}`} opacity={Math.max(0.15, tr.opacity + taut * 0.28 - slack * 0.15)}>
                      <path
                        d={tr.d}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={1.05}
                        strokeLinecap="round"
                      />
                      <circle cx={tr.tipX} cy={tr.tipY} r={1.35} fill={strokeColor} />
                    </g>
                  ))}
                  {/* Varied procedural companion filaments (braided helix / eccentric overtone / twin strands) */}
                  {geom.filaments.map((fl, fi) => (
                    <path
                      key={`fl-${fi}`}
                      d={fl.d}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={fl.width + taut * 0.4}
                      strokeOpacity={Math.max(
                        0.12,
                        (0.34 + taut * 0.36 - slack * 0.16) * fl.opacityFactor
                      )}
                      strokeLinecap="round"
                    />
                  ))}
                  {/* Primary taut piano-wire steel cable */}
                  <path
                    d={geom.mainPath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={
                      (edge.edge_type === 'mainline' ? 3.1 : 2.5) +
                      taut * 1.1 -
                      slack * 0.45 +
                      (isLineageActive ? 0.4 : 0)
                    }
                    strokeOpacity={Math.max(0.42, 0.94 + taut * 0.06 - slack * 0.42)}
                    strokeLinecap="round"
                  />
                  {/* White-hot metallic stress glint — appears ONLY on stretched / twanging cables */}
                  {(taut > 0.04 || Math.abs(twang) > 0.12) && (
                    <path
                      d={geom.mainPath}
                      fill="none"
                      stroke={cfg.isLight ? cfg.rootBg : '#ffffff'}
                      strokeWidth={1.1 + taut * 0.85}
                      strokeOpacity={Math.min(0.92, taut * 0.88 + Math.abs(twang) * 0.22)}
                      strokeLinecap="round"
                    />
                  )}
                  {/* Crisp light pulse */}
                  <path
                    d={geom.mainPath}
                    fill="none"
                    stroke={cfg.isLight ? cfg.rootBg : '#ffffff'}
                    strokeWidth={isStrained || isLineageActive ? 1.8 : 1.4}
                    strokeOpacity={
                      isStrained
                        ? 0.9
                        : slack > 0.15
                        ? 0.22
                        : isLineageActive
                        ? 0.8
                        : cfg.isLight
                        ? 0.72
                        : 0.56
                    }
                    strokeDasharray="18 56"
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

            {/* Pullable Nexus Progress Orbs */}
            {timeline.nodes.map((node) => {
              const p = livePos.get(node.id);
              if (!p) return null;
              const col = branchColorMap.get(node.branch) || cfg.accent;
              const isHighlighted = !lineageSet || lineageSet.has(node.id);
              const isFocused = activeFocusId === node.id;
              const isDragging = draggingNodeId === node.id;
              const stemEndY = p.cardAbove ? p.y - STEM_LEN : p.y + STEM_LEN;

              const radius = isFocused || p.tension > 0.15 ? 16.5 : 15;
              const circumference = 2 * Math.PI * radius;
              const dashOffset =
                circumference * (1 - Math.min(100, Math.max(0, node.progress.percent)) / 100);

              return (
                <g
                  key={`orb-${node.id}`}
                  opacity={isHighlighted ? 1 : 0.2}
                  className="transition-opacity duration-200"
                >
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
                        r={20.5 + p.tension * 2}
                        fill="none"
                        stroke={col}
                        strokeWidth={1.3}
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

                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={isFocused ? 9 : 7.5}
                      fill={node.progress.percent >= 100 ? cfg.success : col}
                      opacity={0.2 + p.tension * 0.22}
                    />
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={isFocused ? 6 : 5.2}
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

          {/* Floating Crisp Goal Cards */}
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
                        if (suppressClickRef.current) return;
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
                    if (suppressClickRef.current) return;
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
                          onClick={() => onSelectTask(tk.id)}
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
