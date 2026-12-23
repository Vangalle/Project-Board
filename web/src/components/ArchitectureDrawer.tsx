import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Code2,
  Eye,
  Maximize2,
  Minimize2,
  Network,
  Palette,
  Plus,
  Save,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type {
  ArchNodeBinding,
  ArchNodeState,
  ArchitectureDoc,
  G4Palette,
  Goal,
  Task,
  TaskStatus,
} from '../types';
import { G4_PALETTES, getStatusVisual, STATUS_ORDER } from '../utils/format';

interface Props {
  architectures: ArchitectureDoc[];
  goals: Goal[];
  tasks: Task[];
  palette: G4Palette;
  onClose: () => void;
  onSelectGoal: (goalId: string) => void;
  onSelectTask: (taskId: string) => void;
  onSaveArchitecture: (payload: {
    id?: string;
    title: string;
    nodes?: Record<string, ArchNodeBinding>;
    mermaid?: string;
    body?: string;
  }) => Promise<ArchitectureDoc>;
  onDeleteArchitecture: (id: string) => Promise<void>;
}

const STARTER_MERMAID = `flowchart TB
  subgraph Client["客户端 / 展示层"]
    web_ui["Web 极客看板 UI"]
  end
  subgraph Server["核心服务层"]
    api_server["HTTP REST + SSE Server"]
    mcp_layer["MCP Server & CLI"]
  end
  subgraph Storage["文件真相源层"]
    store_engine["原子文件存储引擎"]
    yaml_parser["YAML Frontmatter 解析器"]
  end
  web_ui --> api_server
  api_server --> store_engine
  mcp_layer --> store_engine
  store_engine --> yaml_parser`;

function getNodeColors(status: TaskStatus, isLight: boolean): { fill: string; stroke: string; text: string } {
  if (isLight) {
    switch (status) {
      case 'completed':
        return { fill: '#d1fae5', stroke: '#059669', text: '#064e3b' };
      case 'in_progress':
        return { fill: '#ffedd5', stroke: '#ea580c', text: '#7c2d12' };
      case 'assigned':
        return { fill: '#e0f2fe', stroke: '#0284c7', text: '#0c4a6e' };
      case 'stalled':
        return { fill: '#ffe4e6', stroke: '#e11d48', text: '#881337' };
      default:
        return { fill: '#f4f4f5', stroke: '#a1a1aa', text: '#3f3f46' };
    }
  }
  switch (status) {
    case 'completed':
      return { fill: '#064e3b', stroke: '#10b981', text: '#ecfdf5' };
    case 'in_progress':
      return { fill: '#431407', stroke: '#ff5c1a', text: '#fff7ed' };
    case 'assigned':
      return { fill: '#0c4a6e', stroke: '#38bdf8', text: '#f0f9ff' };
    case 'stalled':
      return { fill: '#4c0519', stroke: '#f43f5e', text: '#fff1f2' };
    default:
      return { fill: '#18181b', stroke: '#52525b', text: '#d4d4d8' };
  }
}

/** Appends Mermaid classDef + class directives for flowchart/graph diagrams so developed nodes render colored cleanly. */
function buildColoredMermaid(
  rawSource: string,
  nodeStates: Record<string, ArchNodeState>,
  colorByProgress: boolean,
  isLight: boolean
): string {
  const src = rawSource.trim();
  if (!src || !colorByProgress) return src;
  const entries = Object.values(nodeStates || {});
  if (entries.length === 0) return src;

  const firstLine = src.split('\n').find((l) => l.trim() && !l.trim().startsWith('%%'))?.trim() || '';
  const supportsClassDef =
    firstLine.startsWith('flowchart') ||
    firstLine.startsWith('graph ') ||
    firstLine === 'graph' ||
    firstLine.startsWith('stateDiagram');
  if (!supportsClassDef) return src;

  const lines: string[] = [src, ''];
  for (const st of STATUS_ORDER) {
    const c = getNodeColors(st, isLight);
    const strokeW = st === 'completed' || st === 'in_progress' ? '2.5px' : '1.5px';
    const dash = st === 'stalled' ? ',stroke-dasharray: 5 3' : '';
    lines.push(
      `  classDef pboard_${st} fill:${c.fill},stroke:${c.stroke},color:${c.text},stroke-width:${strokeW}${dash};`
    );
  }
  for (const ns of entries) {
    // Only bind valid simple Mermaid identifiers that appear in the source
    if (/^[A-Za-z0-9_-]+$/.test(ns.node_id) && src.includes(ns.node_id)) {
      lines.push(`  class ${ns.node_id} pboard_${ns.status};`);
    }
  }
  return lines.join('\n');
}

export const ArchitectureDrawer: React.FC<Props> = ({
  architectures,
  goals,
  tasks,
  palette,
  onClose,
  onSelectGoal,
  onSelectTask,
  onSaveArchitecture,
  onDeleteArchitecture,
}) => {
  const { lang, t, statusLabel } = useI18n();
  const cfg = G4_PALETTES[palette];

  const [activeId, setActiveId] = useState<string>(architectures[0]?.id || '');
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [wide, setWide] = useState(false);
  const [colorSync, setColorSync] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Mermaid render state
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [renderError, setRenderError] = useState<string>('');
  const svgHostRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  }>({ active: false, startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0 });

  // Editor state
  const [creatingNew, setCreatingNew] = useState(false);
  const [editId, setEditId] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editMermaid, setEditMermaid] = useState('');
  const [editNodesJson, setEditNodesJson] = useState('{}');
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');

  // Keep activeId valid when architectures list changes
  useEffect(() => {
    if (architectures.length === 0) {
      setActiveId('');
      return;
    }
    if (!architectures.some((a) => a.id === activeId)) {
      setActiveId(architectures[0].id);
    }
  }, [architectures, activeId]);

  const activeDoc = useMemo(
    () => architectures.find((a) => a.id === activeId) || architectures[0] || null,
    [architectures, activeId]
  );

  // Sync editor fields when switching active doc
  const loadEditorFromDoc = useCallback((doc: ArchitectureDoc | null) => {
    if (!doc) {
      setEditId('architecture');
      setEditTitle(lang === 'en' ? 'System Architecture' : '系统架构设计');
      setEditMermaid(STARTER_MERMAID);
      setEditNodesJson(JSON.stringify({}, null, 2));
      return;
    }
    setEditId(doc.id);
    setEditTitle(doc.title);
    setEditMermaid(doc.mermaid || '');
    setEditNodesJson(JSON.stringify(doc.nodes || {}, null, 2));
    setSaveErr('');
  }, [lang]);

  useEffect(() => {
    if (!creatingNew) {
      loadEditorFromDoc(activeDoc);
    }
  }, [activeDoc, creatingNew, loadEditorFromDoc]);

  const nodeList = useMemo(() => {
    if (!activeDoc?.node_states) return [];
    return Object.values(activeDoc.node_states).sort((a, b) => a.node_id.localeCompare(b.node_id));
  }, [activeDoc]);

  const selectedNode: ArchNodeState | null = useMemo(() => {
    if (!selectedNodeId || !activeDoc?.node_states) return null;
    return activeDoc.node_states[selectedNodeId] || null;
  }, [selectedNodeId, activeDoc]);

  const goalMap = useMemo(() => new Map(goals.map((g) => [g.id, g])), [goals]);
  const taskMap = useMemo(() => new Map(tasks.map((tk) => [tk.id, tk])), [tasks]);

  // Render Mermaid diagram whenever source, node states, palette, or colorSync changes
  useEffect(() => {
    if (mode !== 'view' || !activeDoc?.mermaid) {
      setSvgMarkup('');
      setRenderError('');
      return;
    }

    let cancelled = false;
    const renderDiagram = async () => {
      try {
        const { default: mermaid } = await import('mermaid');
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'loose',
          theme: cfg.isLight ? 'default' : 'dark',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          flowchart: {
            useMaxWidth: false,
            curve: 'basis',
            padding: 14,
          },
          themeVariables: cfg.isLight
            ? {
                primaryColor: '#ffffff',
                primaryBorderColor: '#a1a1aa',
                primaryTextColor: '#18181b',
                lineColor: '#71717a',
                clusterBkg: '#f4f4f5',
                clusterBorder: '#d4d4d8',
              }
            : {
                primaryColor: '#18181b',
                primaryBorderColor: '#52525b',
                primaryTextColor: '#f4f4f5',
                lineColor: '#71717a',
                clusterBkg: '#111114',
                clusterBorder: '#27272a',
              },
        });

        const annotated = buildColoredMermaid(
          activeDoc.mermaid,
          activeDoc.node_states || {},
          colorSync,
          cfg.isLight
        );
        const renderId = `pboard-arch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const { svg } = await mermaid.render(renderId, annotated);
        if (!cancelled) {
          setSvgMarkup(svg);
          setRenderError('');
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : String(err));
          setSvgMarkup('');
        }
      }
    };

    void renderDiagram();
    return () => {
      cancelled = true;
    };
  }, [activeDoc, colorSync, cfg.isLight, mode]);

  // Attach interactive click & highlight styles to bound Mermaid SVG nodes
  useEffect(() => {
    const host = svgHostRef.current;
    if (!host || !svgMarkup || !activeDoc?.node_states) return;

    const boundIds = Object.keys(activeDoc.node_states);
    if (boundIds.length === 0) return;

    const cleanups: (() => void)[] = [];
    const nodeGroups = host.querySelectorAll<SVGGElement>('g.node, g.statediagram-state, g.cluster');

    nodeGroups.forEach((g) => {
      const domId = g.getAttribute('id') || '';
      const matched = boundIds.find(
        (nid) =>
          domId === nid ||
          domId.startsWith(`flowchart-${nid}-`) ||
          domId.startsWith(`state-${nid}-`) ||
          domId.includes(`-${nid}-`)
      );
      if (!matched) return;

      g.style.cursor = 'pointer';
      g.setAttribute('data-arch-node', matched);
      if (selectedNodeId === matched) {
        g.style.filter = `drop-shadow(0 0 8px ${cfg.accent})`;
      } else {
        g.style.filter = '';
      }

      const onClick = (ev: MouseEvent) => {
        ev.stopPropagation();
        setSelectedNodeId((cur) => (cur === matched ? null : matched));
      };
      g.addEventListener('click', onClick);
      cleanups.push(() => g.removeEventListener('click', onClick));
    });

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [svgMarkup, activeDoc, selectedNodeId, cfg.accent]);

  const fitDiagram = useCallback(() => {
    const el = scrollRef.current;
    const svg = svgHostRef.current?.querySelector('svg');
    if (!el || !svg) {
      setZoom(1);
      return;
    }
    const bbox = svg.getBoundingClientRect();
    if (bbox.width <= 0 || bbox.height <= 0) return;
    const naturalW = bbox.width / zoom;
    const naturalH = bbox.height / zoom;
    const scale = Math.min(1.1, (el.clientWidth - 36) / naturalW, (el.clientHeight - 36) / naturalH);
    setZoom(Math.max(0.45, Number(scale.toFixed(2))));
  }, [zoom]);

  const onMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-arch-node]')) return;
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim()) return;
    setSaving(true);
    setSaveErr('');
    try {
      let parsedNodes: Record<string, ArchNodeBinding> | undefined;
      const trimmedJson = editNodesJson.trim();
      if (trimmedJson) {
        parsedNodes = JSON.parse(trimmedJson) as Record<string, ArchNodeBinding>;
      }
      const saved = await onSaveArchitecture({
        id: editId.trim() || undefined,
        title: editTitle.trim(),
        mermaid: editMermaid,
        nodes: parsedNodes,
      });
      setCreatingNew(false);
      setActiveId(saved.id);
      setMode('view');
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : 'SAVE_FAILED');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateStarter = async () => {
    setSaving(true);
    try {
      const saved = await onSaveArchitecture({
        id: 'architecture',
        title: lang === 'en' ? 'System Architecture' : '系统架构设计',
        mermaid: STARTER_MERMAID,
        nodes: {},
      });
      setActiveId(saved.id);
      setMode('view');
    } finally {
      setSaving(false);
    }
  };

  const inputStyle = {
    backgroundColor: cfg.rootBg,
    borderColor: cfg.border,
    color: cfg.textPrimary,
  };

  return (
    <div
      className={`fixed top-14 right-3 bottom-3 z-40 border shadow-2xl flex flex-col font-mono-geek transition-all duration-200 ${
        wide ? 'w-[860px] max-w-[95vw]' : 'w-[580px] max-w-[92vw]'
      }`}
      style={{
        backgroundColor: cfg.panelBg,
        borderColor: cfg.borderStrong,
        color: cfg.textPrimary,
        boxShadow: cfg.isLight
          ? '0 16px 48px rgba(17,17,20,0.18)'
          : '0 20px 60px rgba(0,0,0,0.72)',
      }}
    >
      {/* Floating Header */}
      <div
        className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-2.5 border-b"
        style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.border }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Network className="w-4 h-4 shrink-0" style={{ color: cfg.accentText }} />
          <span className="text-xs font-bold truncate" style={{ color: cfg.textPrimary }}>
            {t('archDrawerTitle')}
          </span>
          {activeDoc && activeDoc.summary.total_nodes > 0 && (
            <span
              className="text-[10px] px-1.5 py-0.2 border font-bold shrink-0"
              style={{
                borderColor: `${cfg.success}66`,
                color: cfg.successText,
                backgroundColor: `${cfg.success}14`,
              }}
            >
              {activeDoc.summary.completed_nodes}/{activeDoc.summary.total_nodes} (
              {Math.round(activeDoc.summary.percent)}%)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setWide((v) => !v)}
            className="p-1 border hover:bg-white/10 cursor-pointer"
            style={{ borderColor: cfg.border, color: cfg.textSecondary }}
            title={t('archExpandWidth')}
          >
            {wide ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 border hover:bg-white/10 cursor-pointer"
            style={{ borderColor: cfg.border, color: cfg.textSecondary }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Diagram Tabs + View/Edit & Zoom Toolbar */}
      <div
        className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b text-[11px]"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
      >
        {/* Diagram Switcher */}
        <div className="flex items-center gap-1 flex-wrap">
          {architectures.map((doc) => {
            const active = !creatingNew && doc.id === activeDoc?.id;
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => {
                  setCreatingNew(false);
                  setActiveId(doc.id);
                  setSelectedNodeId(null);
                }}
                className="px-2 py-1 border cursor-pointer font-sans-geek"
                style={{
                  borderColor: active ? cfg.accent : cfg.border,
                  backgroundColor: active ? cfg.accentSoft : cfg.rootBg,
                  color: active ? cfg.accentText : cfg.textSecondary,
                  fontWeight: active ? 700 : 400,
                }}
              >
                {doc.title}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setCreatingNew(true);
              setEditId('');
              setEditTitle('');
              setEditMermaid(STARTER_MERMAID);
              setEditNodesJson('{}');
              setSaveErr('');
              setMode('edit');
            }}
            className="inline-flex items-center gap-0.5 px-2 py-1 border hover:bg-white/10 cursor-pointer"
            style={{ borderColor: cfg.border, color: cfg.textMuted }}
            title={t('archNewDiagram')}
          >
            <Plus className="w-3 h-3" /> {t('archNewDiagram')}
          </button>
        </div>

        {/* Controls */}
        <div className="flex items-center gap-1.5">
          {mode === 'view' && activeDoc && (
            <>
              <button
                type="button"
                onClick={() => setColorSync((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 border cursor-pointer"
                style={{
                  borderColor: colorSync ? cfg.success : cfg.border,
                  backgroundColor: colorSync ? `${cfg.success}18` : cfg.rootBg,
                  color: colorSync ? cfg.successText : cfg.textMuted,
                }}
              >
                <Palette className="w-3 h-3" /> {t('archColorSync')}
              </button>

              <div
                className="inline-flex items-center border"
                style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
              >
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.1).toFixed(2))))}
                  className="p-1 hover:bg-white/10 cursor-pointer"
                  title={t('zoomOut')}
                >
                  <ZoomOut className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="px-1.5 py-0.5 border-x text-[10px] hover:bg-white/10 cursor-pointer"
                  style={{ borderColor: cfg.border, color: cfg.textSecondary }}
                  title={t('resetZoom')}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.1).toFixed(2))))}
                  className="p-1 hover:bg-white/10 cursor-pointer"
                  title={t('zoomIn')}
                >
                  <ZoomIn className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={fitDiagram}
                  className="p-1 border-l hover:bg-white/10 cursor-pointer"
                  style={{ borderColor: cfg.border }}
                  title={t('fitCanvas')}
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
              </div>
            </>
          )}

          {activeDoc && (
            <div className="inline-flex border" style={{ borderColor: cfg.border }}>
              <button
                type="button"
                onClick={() => {
                  setCreatingNew(false);
                  setMode('view');
                }}
                className="inline-flex items-center gap-1 px-2 py-1 cursor-pointer"
                style={{
                  backgroundColor: mode === 'view' ? cfg.textPrimary : cfg.rootBg,
                  color: mode === 'view' ? cfg.rootBg : cfg.textMuted,
                  fontWeight: mode === 'view' ? 700 : 400,
                }}
              >
                <Eye className="w-3 h-3" /> {t('archViewMode')}
              </button>
              <button
                type="button"
                onClick={() => setMode('edit')}
                className="inline-flex items-center gap-1 px-2 py-1 border-l cursor-pointer"
                style={{
                  borderColor: cfg.border,
                  backgroundColor: mode === 'edit' ? cfg.textPrimary : cfg.rootBg,
                  color: mode === 'edit' ? cfg.rootBg : cfg.textMuted,
                  fontWeight: mode === 'edit' ? 700 : 400,
                }}
              >
                <Code2 className="w-3 h-3" /> {t('archEditMode')}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Content */}
      {!activeDoc && mode === 'view' ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
          <Network className="w-9 h-9 opacity-45" style={{ color: cfg.accentText }} />
          <div className="text-sm font-bold">{t('archEmptyTitle')}</div>
          <div className="text-xs font-sans-geek max-w-md leading-relaxed" style={{ color: cfg.textMuted }}>
            {t('archEmptyDesc')}
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleCreateStarter}
            className="inline-flex items-center gap-1.5 px-4 py-2 border text-xs font-bold cursor-pointer"
            style={{
              backgroundColor: cfg.accent,
              color: cfg.accentContrast,
              borderColor: cfg.accent,
            }}
          >
            <Plus className="w-3.5 h-3.5" /> {t('archCreateDefault')}
          </button>
        </div>
      ) : mode === 'edit' ? (
        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
          {saveErr && (
            <div className="p-2 border" style={{ borderColor: cfg.danger, color: '#fb7185' }}>
              ERR: {saveErr}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span style={{ color: cfg.textMuted }}>{t('archTitleLabel')}</span>
              <input
                required
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder={lang === 'en' ? 'System Architecture' : '系统架构设计'}
                className="w-full px-2.5 py-1.5 border outline-none font-sans-geek"
                style={inputStyle}
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: cfg.textMuted }}>{t('archIdLabel')}</span>
              <input
                value={editId}
                disabled={!creatingNew && Boolean(activeDoc)}
                onChange={(e) => setEditId(e.target.value)}
                placeholder="architecture"
                className="w-full px-2.5 py-1.5 border outline-none disabled:opacity-60"
                style={inputStyle}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>{t('archMermaidLabel')}</span>
            <textarea
              rows={12}
              value={editMermaid}
              onChange={(e) => setEditMermaid(e.target.value)}
              className="w-full px-2.5 py-2 border outline-none font-mono-geek leading-relaxed"
              style={inputStyle}
            />
          </label>

          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>{t('archNodesJsonLabel')}</span>
            <textarea
              rows={7}
              value={editNodesJson}
              onChange={(e) => setEditNodesJson(e.target.value)}
              className="w-full px-2.5 py-2 border outline-none font-mono-geek leading-relaxed"
              style={inputStyle}
            />
          </label>

          <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: cfg.border }}>
            {!creatingNew && activeDoc ? (
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const msg =
                    lang === 'en'
                      ? `Delete architecture document ${activeDoc.title}?`
                      : `确认删除架构图「${activeDoc.title}」？`;
                  if (!window.confirm(msg)) return;
                  setSaving(true);
                  try {
                    await onDeleteArchitecture(activeDoc.id);
                    setMode('view');
                  } finally {
                    setSaving(false);
                  }
                }}
                className="inline-flex items-center gap-1 cursor-pointer"
                style={{ color: '#fb7185' }}
              >
                <Trash2 className="w-3.5 h-3.5" /> {t('archDeleteBtn')}
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCreatingNew(false);
                  setMode('view');
                }}
                className="px-3 py-1.5 border cursor-pointer"
                style={{ borderColor: cfg.border, color: cfg.textMuted }}
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 border font-bold cursor-pointer"
                style={{
                  borderColor: cfg.accent,
                  backgroundColor: cfg.accent,
                  color: cfg.accentContrast,
                }}
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? t('saving') : t('archSaveBtn')}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Progress Color Legend */}
          <div
            className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 border-b text-[10.5px]"
            style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border }}
          >
            <div className="flex items-center gap-2.5 flex-wrap">
              {STATUS_ORDER.map((st) => {
                const c = getNodeColors(st, cfg.isLight);
                return (
                  <span key={st} className="inline-flex items-center gap-1" style={{ color: cfg.textSecondary }}>
                    <span
                      className="w-2.5 h-2.5 border inline-block"
                      style={{ backgroundColor: c.fill, borderColor: c.stroke }}
                    />
                    {statusLabel(st)}
                  </span>
                );
              })}
            </div>
            {activeDoc?.file_path && (
              <span className="text-[10px] truncate max-w-[180px]" style={{ color: cfg.textMuted }} title={activeDoc.file_path}>
                {activeDoc.file_path.split('/').slice(-2).join('/')}
              </span>
            )}
          </div>

          {/* Interactive Mermaid SVG Viewport */}
          <div
            ref={scrollRef}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={endDrag}
            onMouseLeave={endDrag}
            className={`flex-1 min-h-[220px] overflow-auto relative cursor-grab active:cursor-grabbing select-none p-4 ${
              cfg.isLight ? 'dot-matrix-light' : 'dot-matrix-bg'
            }`}
          >
            {renderError ? (
              <div
                className="p-3 border text-xs space-y-1.5"
                style={{ borderColor: cfg.danger, backgroundColor: cfg.panelBg, color: '#fb7185' }}
              >
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> {t('archRenderErr')}
                </div>
                <pre className="whitespace-pre-wrap text-[11px] opacity-85">{renderError}</pre>
              </div>
            ) : (
              <div
                ref={svgHostRef}
                className="inline-block origin-top-left transition-transform duration-150"
                style={{ transform: `scale(${zoom})` }}
                dangerouslySetInnerHTML={{ __html: svgMarkup }}
              />
            )}
          </div>

          {/* Bottom Bound Nodes Bar & Selected Node Inspector */}
          <div
            className="shrink-0 max-h-[42%] overflow-y-auto border-t p-3 space-y-2.5 text-xs"
            style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.border }}
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold" style={{ color: cfg.textSecondary }}>
                {t('archBoundNodes')} ({nodeList.length})
              </span>
              <span className="text-[10px] truncate" style={{ color: cfg.textMuted }}>
                {t('archClickHint')}
              </span>
            </div>

            {nodeList.length === 0 ? (
              <div
                className="p-2.5 border border-dashed text-[11px] font-sans-geek"
                style={{ borderColor: cfg.border, color: cfg.textMuted }}
              >
                {t('archNoBoundNodes')}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {nodeList.map((ns) => {
                  const vis = getStatusVisual(ns.status, palette);
                  const isSel = selectedNodeId === ns.node_id;
                  return (
                    <button
                      key={ns.node_id}
                      type="button"
                      onClick={() =>
                        setSelectedNodeId((cur) => (cur === ns.node_id ? null : ns.node_id))
                      }
                      className="inline-flex items-center gap-1.5 px-2 py-1 border text-[11px] cursor-pointer transition"
                      style={{
                        borderColor: isSel ? cfg.accent : vis.badgeBorder,
                        backgroundColor: isSel ? cfg.accentSoft : vis.badgeBg,
                        color: isSel ? cfg.accentText : vis.badgeText,
                      }}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: vis.dot }}
                      />
                      <span className="font-bold">{ns.node_id}</span>
                      {ns.label && ns.label !== ns.node_id && (
                        <span className="font-sans-geek opacity-85 max-w-[120px] truncate">
                          {ns.label}
                        </span>
                      )}
                      {ns.progress.total > 0 && (
                        <span className="opacity-75 text-[10px]">
                          {ns.progress.completed}/{ns.progress.total}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Selected Node Drill-Down Card */}
            {selectedNode && (() => {
              const vis = getStatusVisual(selectedNode.status, palette);
              const pct = Math.round(selectedNode.progress.percent || 0);
              return (
                <div
                  className="p-3 border space-y-2"
                  style={{ borderColor: cfg.accent, backgroundColor: cfg.rootBg }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold" style={{ color: cfg.accentText }}>
                        {selectedNode.node_id}
                      </span>
                      {selectedNode.label && selectedNode.label !== selectedNode.node_id && (
                        <span className="font-sans-geek font-semibold truncate">
                          {selectedNode.label}
                        </span>
                      )}
                    </div>
                    <span
                      className="text-[10px] px-1.5 py-0.2 border font-semibold shrink-0"
                      style={{
                        backgroundColor: vis.badgeBg,
                        color: vis.badgeText,
                        borderColor: vis.badgeBorder,
                      }}
                    >
                      {statusLabel(selectedNode.status)} · {selectedNode.progress.completed}/
                      {selectedNode.progress.total} ({pct}%)
                    </span>
                  </div>

                  {/* Linked Goals */}
                  {selectedNode.goal_ids && selectedNode.goal_ids.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px]" style={{ color: cfg.textMuted }}>
                        {t('archLinkedGoals')} ({selectedNode.goal_ids.length})
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {selectedNode.goal_ids.map((gid) => {
                          const g = goalMap.get(gid);
                          return (
                            <button
                              key={gid}
                              type="button"
                              onClick={() => onSelectGoal(gid)}
                              className="px-2 py-0.5 border text-[11px] hover:bg-white/10 cursor-pointer"
                              style={{ borderColor: cfg.borderStrong, color: cfg.accentText }}
                            >
                              {gid}
                              {g ? ` · ${g.title}` : ''}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Linked Tasks */}
                  {selectedNode.task_ids && selectedNode.task_ids.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px]" style={{ color: cfg.textMuted }}>
                        {t('archLinkedTasks')} ({selectedNode.task_ids.length})
                      </div>
                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        {selectedNode.task_ids.map((tid) => {
                          const tk = taskMap.get(tid);
                          if (!tk) return null;
                          const tvis = getStatusVisual(tk.effective_status, palette);
                          return (
                            <button
                              key={tid}
                              type="button"
                              onClick={() => onSelectTask(tid)}
                              className="w-full text-left flex items-center justify-between gap-2 px-2 py-1 border hover:bg-white/10 cursor-pointer text-[11px]"
                              style={{ borderColor: cfg.border, backgroundColor: cfg.panelBg }}
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: tvis.dot }}
                                />
                                <span className="font-semibold shrink-0">{tk.id}</span>
                                <span className="font-sans-geek truncate">{tk.title}</span>
                              </div>
                              <span className="text-[10px] shrink-0" style={{ color: tvis.badgeText }}>
                                {statusLabel(tk.effective_status)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};
