import React, { useMemo, useState } from 'react';
import { ArrowRight, FileText, Info, Send, Terminal } from 'lucide-react';
import { useI18n } from '../i18n';
import type { AgentConfig, CommKind, CommMessage, G4Palette, Task } from '../types';
import { formatDateTime, G4_PALETTES, getAgentColor, optionClass } from '../utils/format';

interface Props {
  comms: CommMessage[];
  agents: AgentConfig[];
  tasks: Task[];
  palette: G4Palette;
  onPostComm: (payload: {
    task_id?: string;
    from_agent: string;
    to_agent: string;
    kind: CommKind;
    body: string;
  }) => Promise<void>;
  onSelectTask: (taskId: string) => void;
}

export const CommsPanel: React.FC<Props> = ({
  comms,
  agents,
  tasks,
  palette,
  onPostComm,
  onSelectTask,
}) => {
  const { t, commKindLabel } = useI18n();
  const [fromAgent, setFromAgent] = useState('user');
  const [toAgent, setToAgent] = useState('*');
  const [taskId, setTaskId] = useState('');
  const [kind, setKind] = useState<CommKind>('handoff');
  const [body, setBody] = useState('');
  const [filterGroup, setFilterGroup] = useState<'all' | 'handoff' | 'claim' | 'blocker'>('all');
  const [submitting, setSubmitting] = useState(false);

  const cfg = G4_PALETTES[palette];
  const optCls = optionClass(palette);

  const visibleComms = useMemo(() => {
    if (filterGroup === 'all') return comms;
    if (filterGroup === 'handoff') return comms.filter((c) => c.kind === 'handoff' || c.kind === 'update');
    if (filterGroup === 'claim') return comms.filter((c) => c.kind === 'claim_request' || c.kind === 'claim_ack');
    return comms.filter((c) => c.kind === 'blocker' || c.kind === 'question' || c.kind === 'review');
  }, [comms, filterGroup]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setSubmitting(true);
    try {
      await onPostComm({
        task_id: taskId || undefined,
        from_agent: fromAgent,
        to_agent: toAgent,
        kind,
        body: body.trim(),
      });
      setBody('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col lg:flex-row h-full overflow-hidden font-mono-geek">
      <div className="flex-1 overflow-y-auto p-5 space-y-3">
        {/* Clear explanation banner */}
        <div
          className="flex items-start gap-2.5 p-3 border text-xs font-sans-geek"
          style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border, color: cfg.textSecondary }}
        >
          <Info className="w-4 h-4 shrink-0 mt-0.5" style={{ color: cfg.info }} />
          <div>
            <span className="font-semibold" style={{ color: cfg.textPrimary }}>
              {t('commsExplainTitle')}
            </span>{' '}
            {t('commsExplainBody')}
          </div>
        </div>

        {/* Filter Chips */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b text-xs"
          style={{ borderColor: cfg.border }}
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'all', label: `${t('filterAll')} (${comms.length})` },
                { id: 'handoff', label: t('filterHandoff') },
                { id: 'claim', label: t('filterClaim') },
                { id: 'blocker', label: t('filterBlocker') },
              ] as const
            ).map((f) => {
              const active = filterGroup === f.id;
              return (
                <button
                  key={f.id}
                  onClick={() => setFilterGroup(f.id)}
                  className="px-2.5 py-1 border cursor-pointer transition"
                  style={{
                    backgroundColor: active ? cfg.textPrimary : cfg.panelBg,
                    color: active ? cfg.rootBg : cfg.textSecondary,
                    borderColor: active ? cfg.textPrimary : cfg.border,
                    fontWeight: active ? 700 : 400,
                  }}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
          <span style={{ color: cfg.textMuted }}>{visibleComms.length} {t('fileRecords')}</span>
        </div>

        {visibleComms.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: cfg.textMuted }}>
            {t('commsEmpty')}
          </div>
        ) : (
          visibleComms.map((c) => (
            <div
              key={c.id}
              className="border p-3.5"
              style={{ backgroundColor: cfg.cardBg, borderColor: cfg.border }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-bold" style={{ color: getAgentColor(c.from_agent, agents, palette) }}>
                    @{c.from_agent}
                  </span>
                  <ArrowRight className="w-3 h-3 opacity-50" />
                  <span
                    className="font-bold"
                    style={{
                      color:
                        c.to_agent === '*'
                          ? cfg.textMuted
                          : getAgentColor(c.to_agent, agents, palette),
                    }}
                  >
                    {c.to_agent === '*' ? t('broadcastAll') : `@${c.to_agent}`}
                  </span>
                  <span
                    className="text-[10px] px-1.5 py-0.2 border"
                    style={{
                      borderColor: `${cfg.accent}66`,
                      color: cfg.accentText,
                      backgroundColor: cfg.accentSoft,
                    }}
                  >
                    {commKindLabel(c.kind) || c.kind}
                  </span>
                  {c.task_id && (
                    <button
                      onClick={() => onSelectTask(c.task_id!)}
                      className="text-[11px] px-1.5 py-0.2 border hover:underline cursor-pointer"
                      style={{ borderColor: cfg.borderStrong, color: cfg.textPrimary }}
                    >
                      {c.task_id}
                    </button>
                  )}
                </div>
                <span className="text-[11px]" style={{ color: cfg.textMuted }}>
                  {formatDateTime(c.created_at)}
                </span>
              </div>

              <div
                className="text-xs whitespace-pre-wrap leading-relaxed font-sans-geek"
                style={{ color: cfg.textPrimary }}
              >
                {c.body}
              </div>

              <div
                className="mt-2.5 pt-2 border-t flex items-center gap-1.5 text-[10px] truncate"
                style={{ borderColor: cfg.border, color: cfg.textMuted }}
              >
                <FileText className="w-3 h-3 shrink-0" />
                <span className="truncate">{c.file_path}</span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="w-full lg:w-96 shrink-0 border-t lg:border-t-0 lg:border-l p-5 flex flex-col gap-3 text-xs"
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.border }}
      >
        <div className="font-bold flex items-center gap-1.5" style={{ color: cfg.accentText }}>
          <Terminal className="w-3.5 h-3.5" />
          {t('writeCommTitle')}
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="space-y-1">
            <span style={{ color: cfg.textMuted }}>{t('fromLabel')}</span>
            <select
              value={fromAgent}
              onChange={(e) => setFromAgent(e.target.value)}
              className="w-full px-2 py-1.5 border outline-none"
              style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
            >
              <option value="user" className={optCls}>{t('humanLead')}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id} className={optCls}>@{a.id}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span style={{ color: cfg.textMuted }}>{t('toLabel')}</span>
            <select
              value={toAgent}
              onChange={(e) => setToAgent(e.target.value)}
              className="w-full px-2 py-1.5 border outline-none"
              style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
            >
              <option value="*" className={optCls}>{t('broadcastAll')}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id} className={optCls}>@{a.id}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="space-y-1">
            <span style={{ color: cfg.textMuted }}>{t('kindLabel')}</span>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as CommKind)}
              className="w-full px-2 py-1.5 border outline-none"
              style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
            >
              <option value="handoff" className={optCls}>{commKindLabel('handoff')}</option>
              <option value="update" className={optCls}>{commKindLabel('update')}</option>
              <option value="question" className={optCls}>{commKindLabel('question')}</option>
              <option value="review" className={optCls}>{commKindLabel('review')}</option>
              <option value="blocker" className={optCls}>{commKindLabel('blocker')}</option>
            </select>
          </label>
          <label className="space-y-1">
            <span style={{ color: cfg.textMuted }}>{t('taskRefLabel')}</span>
            <select
              value={taskId}
              onChange={(e) => setTaskId(e.target.value)}
              className="w-full px-2 py-1.5 border outline-none"
              style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
            >
              <option value="" className={optCls}>{t('noLink')}</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id} className={optCls}>{t.id}</option>
              ))}
            </select>
          </label>
        </div>

        <label className="space-y-1 flex-1 flex flex-col">
          <span style={{ color: cfg.textMuted }}>{t('bodyLabel')}</span>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={7}
            placeholder={t('commPlaceholder')}
            className="w-full flex-1 px-2.5 py-2 border outline-none resize-none font-sans-geek"
            style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
          />
        </label>

        <button
          type="submit"
          disabled={submitting || !body.trim()}
          className="inline-flex items-center justify-center gap-1.5 py-2 px-3 border font-bold cursor-pointer disabled:opacity-40"
          style={{
            backgroundColor: cfg.accent,
            color: cfg.accentContrast,
            borderColor: cfg.accent,
          }}
        >
          <Send className="w-3.5 h-3.5" />
          {submitting ? t('writing') : t('sendComm')}
        </button>
      </form>
    </div>
  );
};
