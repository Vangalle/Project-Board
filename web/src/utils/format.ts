import type { AgentConfig, G4Palette, TaskStatus } from '../types';

export const STATUS_ORDER: TaskStatus[] = [
  'unassigned',
  'assigned',
  'in_progress',
  'stalled',
  'completed',
];

export const STATUS_LABELS: Record<TaskStatus, { zh: string; en: string; code: string }> = {
  unassigned: { zh: '未分配', en: 'Unassigned', code: 'IDLE' },
  assigned: { zh: '已分配/未开始', en: 'Assigned', code: 'ARMED' },
  in_progress: { zh: '任务中', en: 'In Progress', code: 'ACTIVE' },
  stalled: { zh: '已搁置', en: 'Stalled >3d', code: 'HALT' },
  completed: { zh: '已完成', en: 'Completed', code: 'DONE' },
};

export interface StatusVisual {
  dot: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  rail: string;
}

export interface PaletteConfig {
  id: G4Palette;
  isLight: boolean;
  label: string;
  desc: string;
  swatch: string;
  rootBg: string;
  panelBg: string;
  panelBgAlt: string;
  cardBg: string;
  cardHoverBg: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentText: string;
  accentSoft: string;
  accentContrast: string;
  success: string;
  successText: string;
  info: string;
  danger: string;
  dangerText: string;
  timelineColors: string[];
  pulseStroke: string;
}

export const G4_PALETTES: Record<G4Palette, PaletteConfig> = {
  braun: {
    id: 'braun',
    isLight: false,
    label: 'BRAUN·橙黑',
    desc: '经典工业碳黑 + Braun 安全橙 + 冰青 + LED 翠绿',
    swatch: '#ff5c1a',
    rootBg: '#0a0a0c',
    panelBg: '#101013',
    panelBgAlt: '#15151a',
    cardBg: '#16161b',
    cardHoverBg: '#1c1c23',
    border: '#25252c',
    borderStrong: '#3c3c46',
    textPrimary: '#f4f4f6',
    textSecondary: '#b4b4c0',
    textMuted: '#71717e',
    accent: '#ff5c1a',
    accentText: '#ff7a42',
    accentSoft: 'rgba(255, 92, 26, 0.13)',
    accentContrast: '#0a0a0c',
    success: '#10b981',
    successText: '#34d399',
    info: '#38bdf8',
    danger: '#e11d48',
    dangerText: '#fb7185',
    timelineColors: ['#f4f4f6', '#ff5c1a', '#38bdf8', '#10b981', '#a78bfa'],
    pulseStroke: '#ffffff',
  },
  amber: {
    id: 'amber',
    isLight: false,
    label: 'TVA·流金暗黑',
    desc: '深邃黑曜石 + 流金琥珀 + 青铜光轨 + 翡翠绿',
    swatch: '#f59e0b',
    rootBg: '#0b0a09',
    panelBg: '#12110f',
    panelBgAlt: '#181613',
    cardBg: '#191714',
    cardHoverBg: '#211e1a',
    border: '#2c2823',
    borderStrong: '#474038',
    textPrimary: '#f6f2eb',
    textSecondary: '#beb6aa',
    textMuted: '#7d7569',
    accent: '#f59e0b',
    accentText: '#fbbf24',
    accentSoft: 'rgba(245, 158, 11, 0.14)',
    accentContrast: '#0b0a09',
    success: '#22c55e',
    successText: '#4ade80',
    info: '#22d3ee',
    danger: '#f43f5e',
    dangerText: '#fb7185',
    timelineColors: ['#fbbf24', '#22d3ee', '#34d399', '#fb7185', '#c084fc'],
    pulseStroke: '#ffffff',
  },
  titanium: {
    id: 'titanium',
    isLight: false,
    label: 'TITANIUM·钛灰',
    desc: '冷钛灰单色极简 + 电光青柠信号 + 冰白高对比',
    swatch: '#a3e635',
    rootBg: '#090a0d',
    panelBg: '#0f1116',
    panelBgAlt: '#151820',
    cardBg: '#151821',
    cardHoverBg: '#1c202c',
    border: '#242936',
    borderStrong: '#3b4356',
    textPrimary: '#eef1f7',
    textSecondary: '#a9b2c5',
    textMuted: '#687389',
    accent: '#a3e635',
    accentText: '#bef264',
    accentSoft: 'rgba(163, 230, 53, 0.13)',
    accentContrast: '#090a0d',
    success: '#34d399',
    successText: '#6ee7b7',
    info: '#60a5fa',
    danger: '#fb7185',
    dangerText: '#fda4af',
    timelineColors: ['#e2e8f0', '#a3e635', '#60a5fa', '#f472b6', '#2dd4bf'],
    pulseStroke: '#ffffff',
  },
  // Pure White Industrial Geek Theme (Pure #ffffff canvas + crisp cool-neutral hairlines + Braun orange)
  light: {
    id: 'light',
    isLight: true,
    label: 'PURE·纯白',
    desc: '纯净白底 + 炭黑精密线框 + Braun 橙信号',
    swatch: '#ffffff',
    rootBg: '#ffffff',
    panelBg: '#ffffff',
    panelBgAlt: '#fafafa',
    cardBg: '#ffffff',
    cardHoverBg: '#f9fafb',
    border: '#e4e4e7',
    borderStrong: '#a1a1aa',
    textPrimary: '#09090b',
    textSecondary: '#3f3f46',
    textMuted: '#71717a',
    accent: '#e84c00',
    accentText: '#d44200',
    accentSoft: 'rgba(232, 76, 0, 0.08)',
    accentContrast: '#ffffff',
    success: '#059669',
    successText: '#047857',
    info: '#0284c7',
    danger: '#dc2626',
    dangerText: '#b91c1c',
    timelineColors: ['#09090b', '#e84c00', '#0284c7', '#059669', '#7c3aed'],
    pulseStroke: '#ffffff',
  },
};

export function getStatusVisual(status: TaskStatus, palette: G4Palette): StatusVisual {
  const p = G4_PALETTES[palette];
  const map: Record<TaskStatus, StatusVisual> = {
    unassigned: {
      dot: p.isLight ? '#71717a' : '#6b6b78',
      badgeBg: p.isLight ? '#f4f4f5' : 'rgba(113, 113, 126, 0.12)',
      badgeText: p.textSecondary,
      badgeBorder: p.borderStrong,
      rail: p.isLight ? '#a1a1aa' : '#52525e',
    },
    assigned: {
      dot: p.info,
      badgeBg: `${p.info}16`,
      badgeText: p.info,
      badgeBorder: `${p.info}55`,
      rail: p.info,
    },
    in_progress: {
      dot: p.accent,
      badgeBg: p.accentSoft,
      badgeText: p.accentText,
      badgeBorder: `${p.accent}66`,
      rail: p.accent,
    },
    stalled: {
      dot: p.danger,
      badgeBg: `${p.danger}18`,
      badgeText: p.dangerText,
      badgeBorder: `${p.danger}77`,
      rail: p.danger,
    },
    completed: {
      dot: p.success,
      badgeBg: `${p.success}16`,
      badgeText: p.successText,
      badgeBorder: `${p.success}55`,
      rail: p.success,
    },
  };
  return map[status] ?? map.unassigned;
}

export function optionClass(palette: G4Palette): string {
  return G4_PALETTES[palette].isLight
    ? 'bg-white text-zinc-900'
    : 'bg-zinc-950 text-zinc-100';
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  return d.toISOString().slice(0, 10);
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function getAgentColor(agentId: string | undefined, _agents: AgentConfig[], palette: G4Palette): string {
  const p = G4_PALETTES[palette];
  if (!agentId) return p.textMuted;
  const pal = p.isLight
    ? [p.accentText, p.info, p.successText, '#7c3aed', p.textPrimary]
    : [p.accentText, p.info, p.successText, '#c084fc', p.textPrimary];
  let h = 0;
  for (let i = 0; i < agentId.length; i++) h = (h * 31 + agentId.charCodeAt(i)) % pal.length;
  return pal[Math.abs(h) % pal.length];
}

export function getAgentName(agentId: string | undefined, agents: AgentConfig[]): string {
  if (!agentId) return 'unassigned';
  const found = agents.find((a) => a.id === agentId);
  return found?.name || agentId;
}

export function priorityStyle(priority: string, palette: G4Palette): { bg: string; fg: string; border: string } {
  const p = (priority || 'P2').toUpperCase();
  const cfg = G4_PALETTES[palette];
  if (p === 'P0') return { bg: cfg.accent, fg: cfg.accentContrast, border: cfg.accent };
  if (p === 'P1') {
    return cfg.isLight
      ? { bg: '#18181b', fg: '#ffffff', border: '#18181b' }
      : { bg: 'rgba(244,244,246,0.12)', fg: cfg.textPrimary, border: cfg.borderStrong };
  }
  if (p === 'P2') return { bg: 'transparent', fg: cfg.textSecondary, border: cfg.border };
  return { bg: 'transparent', fg: cfg.textMuted, border: cfg.border };
}
