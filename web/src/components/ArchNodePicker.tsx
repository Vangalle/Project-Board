import React, { useMemo, useState } from 'react';
import { Network, Plus, X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { ArchitectureDoc, G4Palette } from '../types';
import { G4_PALETTES } from '../utils/format';

interface Props {
  value: string[];
  architectures: ArchitectureDoc[];
  palette: G4Palette;
  disabled?: boolean;
  onChange: (next: string[]) => void;
}

/** Collects all known Mermaid node IDs across architecture docs for quick chip selection. */
export const ArchNodePicker: React.FC<Props> = ({
  value,
  architectures,
  palette,
  disabled = false,
  onChange,
}) => {
  const { t } = useI18n();
  const cfg = G4_PALETTES[palette];
  const [customInput, setCustomInput] = useState('');

  const availableNodes = useMemo(() => {
    const map = new Map<string, string>();
    for (const arch of architectures) {
      for (const [nid, binding] of Object.entries(arch.nodes || {})) {
        if (!map.has(nid)) map.set(nid, binding.label || nid);
      }
      for (const [nid, st] of Object.entries(arch.node_states || {})) {
        if (!map.has(nid)) map.set(nid, st.label || nid);
      }
    }
    return Array.from(map.entries())
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [architectures]);

  const toggleNode = (nid: string) => {
    if (disabled) return;
    if (value.includes(nid)) {
      onChange(value.filter((x) => x !== nid));
    } else {
      onChange([...value, nid]);
    }
  };

  const addCustom = () => {
    const clean = customInput.trim();
    if (!clean || disabled) return;
    if (!value.includes(clean)) {
      onChange([...value, clean]);
    }
    setCustomInput('');
  };

  const extraSelected = value.filter((id) => !availableNodes.some((n) => n.id === id));

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px]" style={{ color: cfg.textMuted }}>
        <Network className="w-3 h-3" style={{ color: cfg.info }} />
        <span>{t('archNodesFieldLabel')}</span>
      </div>

      {(availableNodes.length > 0 || extraSelected.length > 0) && (
        <div className="flex flex-wrap gap-1">
          {availableNodes.map((n) => {
            const sel = value.includes(n.id);
            return (
              <button
                key={n.id}
                type="button"
                disabled={disabled}
                onClick={() => toggleNode(n.id)}
                title={n.label}
                className="inline-flex items-center gap-1 px-2 py-0.5 border text-[10.5px] cursor-pointer disabled:opacity-50"
                style={{
                  borderColor: sel ? cfg.info : cfg.border,
                  backgroundColor: sel ? `${cfg.info}1c` : cfg.rootBg,
                  color: sel ? cfg.info : cfg.textMuted,
                }}
              >
                <span className="font-semibold">{n.id}</span>
                {n.label !== n.id && (
                  <span className="font-sans-geek opacity-75 max-w-[90px] truncate">
                    {n.label}
                  </span>
                )}
              </button>
            );
          })}
          {extraSelected.map((id) => (
            <button
              key={id}
              type="button"
              disabled={disabled}
              onClick={() => toggleNode(id)}
              className="inline-flex items-center gap-1 px-2 py-0.5 border text-[10.5px] cursor-pointer"
              style={{
                borderColor: cfg.info,
                backgroundColor: `${cfg.info}1c`,
                color: cfg.info,
              }}
            >
              <span>{id}</span>
              <X className="w-2.5 h-2.5" />
            </button>
          ))}
        </div>
      )}

      <div className="flex gap-1.5">
        <input
          value={customInput}
          disabled={disabled}
          onChange={(e) => setCustomInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCustom();
            }
          }}
          placeholder={t('archNodesFieldPlaceholder')}
          className="flex-1 px-2 py-1 border outline-none text-[11px]"
          style={{
            backgroundColor: cfg.rootBg,
            borderColor: cfg.border,
            color: cfg.textPrimary,
          }}
        />
        <button
          type="button"
          disabled={disabled || !customInput.trim()}
          onClick={addCustom}
          className="px-2 border cursor-pointer disabled:opacity-40"
          style={{ borderColor: cfg.borderStrong, color: cfg.textPrimary }}
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};
