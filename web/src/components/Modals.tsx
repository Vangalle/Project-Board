import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, X, Zap } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { AgentConfig, DispatchRecord, G4Palette, Goal, Task, ValidationIssue } from '../types';
import { G4_PALETTES, optionClass } from '../utils/format';
import {
  formatGoalOptionLabel,
  formatTaskOptionLabel,
  orderGoalsTree,
  orderTasksTree,
} from '../utils/hierarchy';

interface CreateTaskModalProps {
  goals: Goal[];
  tasks: Task[];
  agents: AgentConfig[];
  presetGoalId?: string;
  presetParentTaskId?: string;
  palette: G4Palette;
  onClose: () => void;
  onCreated: () => Promise<void>;
}

export const CreateTaskModal: React.FC<CreateTaskModalProps> = ({
  goals,
  tasks,
  agents,
  presetGoalId,
  presetParentTaskId,
  palette,
  onClose,
  onCreated,
}) => {
  const { t } = useI18n();
  const orderedGoals = useMemo(() => orderGoalsTree(goals), [goals]);
  const orderedTasks = useMemo(() => orderTasksTree(tasks), [tasks]);
  const presetParentTask = tasks.find((tk) => tk.id === presetParentTaskId);

  const [title, setTitle] = useState('');
  const [goalId, setGoalId] = useState(
    presetGoalId || presetParentTask?.goal_id || orderedGoals[0]?.id || ''
  );
  const [parentTaskId, setParentTaskId] = useState(presetParentTaskId || '');
  const [priority, setPriority] = useState('P1');
  const [assignee, setAssignee] = useState('');
  const [autoClaim, setAutoClaim] = useState(false);
  const [codeFile, setCodeFile] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const cfg = G4_PALETTES[palette];
  const optCls = optionClass(palette);
  const inputStyle = {
    backgroundColor: cfg.rootBg,
    borderColor: cfg.border,
    color: cfg.textPrimary,
  };

  const handleParentTaskChange = (nextParentId: string) => {
    setParentTaskId(nextParentId);
    if (nextParentId) {
      const pt = tasks.find((tk) => tk.id === nextParentId);
      if (pt?.goal_id) setGoalId(pt.goal_id);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setErr('');
    try {
      await api.createTask({
        goal_id: goalId,
        parent_task: parentTaskId || undefined,
        title: title.trim(),
        priority,
        assignee: assignee || undefined,
        created_by: assignee || 'user',
        auto_claim: autoClaim,
        code_files: codeFile.trim() ? [{ path: codeFile.trim() }] : undefined,
        body: body.trim() || undefined,
      });
      await onCreated();
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'CREATE_FAILED');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalFrame title={t('createTaskTitle')} palette={palette} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3 text-xs font-mono-geek">
        {err && (
          <div className="p-2 border" style={{ borderColor: cfg.danger, color: '#fb7185' }}>
            ERR: {err}
          </div>
        )}

        <label className="block space-y-1">
          <span style={{ color: cfg.textMuted }}>{t('taskTitleLabel')}</span>
          <input
            required
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('taskTitlePlaceholder')}
            className="w-full px-2.5 py-2 border outline-none font-sans-geek"
            style={inputStyle}
          />
        </label>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>GOAL_ID</span>
            <select value={goalId} onChange={(e) => setGoalId(e.target.value)} className="w-full px-2.5 py-2 border outline-none" style={inputStyle}>
              {orderedGoals.map((g) => (
                <option key={g.id} value={g.id} className={optCls}>
                  {formatGoalOptionLabel(g)}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>PRIORITY</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value)} className="w-full px-2.5 py-2 border outline-none" style={inputStyle}>
              <option value="P0" className={optCls}>P0 CRITICAL</option>
              <option value="P1" className={optCls}>P1 HIGH</option>
              <option value="P2" className={optCls}>P2 MEDIUM</option>
              <option value="P3" className={optCls}>P3 LOW</option>
            </select>
          </label>
        </div>

        <label className="block space-y-1">
          <span style={{ color: cfg.textMuted }}>{t('parentTaskLabel')}</span>
          <select
            value={parentTaskId}
            onChange={(e) => handleParentTaskChange(e.target.value)}
            className="w-full px-2.5 py-2 border outline-none"
            style={inputStyle}
          >
            <option value="" className={optCls}>{t('topLevelTaskOption')}</option>
            {orderedTasks.map((tk) => (
              <option key={tk.id} value={tk.id} className={optCls}>
                {formatTaskOptionLabel(tk)}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>ASSIGNEE</span>
            <select value={assignee} onChange={(e) => setAssignee(e.target.value)} className="w-full px-2.5 py-2 border outline-none" style={inputStyle}>
              <option value="" className={optCls}>@unassigned</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id} className={optCls}>
                  @{a.id} ({a.name})
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>CODE_FILE</span>
            <input value={codeFile} onChange={(e) => setCodeFile(e.target.value)} placeholder="internal/store/store.go" className="w-full px-2.5 py-2 border outline-none" style={inputStyle} />
          </label>
        </div>

        {assignee && (
          <label className="flex items-center gap-2 cursor-pointer pt-1">
            <input type="checkbox" checked={autoClaim} onChange={(e) => setAutoClaim(e.target.checked)} />
            <Zap className="w-3.5 h-3.5" style={{ color: cfg.accentText }} />
            <span className="font-sans-geek">{t('autoClaimCreate')}</span>
          </label>
        )}

        <label className="block space-y-1">
          <span style={{ color: cfg.textMuted }}>BODY (MARKDOWN)</span>
          <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('bodyPlaceholder')} className="w-full px-2.5 py-2 border outline-none font-sans-geek" style={inputStyle} />
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 border cursor-pointer" style={{ borderColor: cfg.border, color: cfg.textMuted }}>
            {t('cancel')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-1.5 border font-bold cursor-pointer"
            style={{ borderColor: cfg.accent, backgroundColor: cfg.accent, color: cfg.accentContrast }}
          >
            {saving ? t('writing') : t('commitTask')}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
};

interface CreateGoalModalProps {
  goals: Goal[];
  agents: AgentConfig[];
  presetParentGoalId?: string;
  presetInheritsFrom?: string[];
  presetBranch?: string;
  palette: G4Palette;
  onClose: () => void;
  onCreated: () => Promise<void>;
}

export const CreateGoalModal: React.FC<CreateGoalModalProps> = ({
  goals,
  agents,
  presetParentGoalId,
  presetInheritsFrom,
  presetBranch,
  palette,
  onClose,
  onCreated,
}) => {
  const { t } = useI18n();
  const orderedGoals = useMemo(() => orderGoalsTree(goals), [goals]);
  const presetParent = goals.find((g) => g.id === presetParentGoalId);

  const [title, setTitle] = useState('');
  const [branch, setBranch] = useState(presetBranch || presetParent?.timeline_branch || 'main');
  const [era, setEra] = useState(presetParent?.era || 'Phase 3');
  const [owner, setOwner] = useState(presetParent?.owner_agent || agents[0]?.id || '');
  const [inheritsFrom, setInheritsFrom] = useState<string[]>(
    presetInheritsFrom || (presetParentGoalId ? [presetParentGoalId] : [])
  );
  const [parentGoal, setParentGoal] = useState(presetParentGoalId || '');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const cfg = G4_PALETTES[palette];
  const optCls = optionClass(palette);
  const inputStyle = {
    backgroundColor: cfg.rootBg,
    borderColor: cfg.border,
    color: cfg.textPrimary,
  };

  const toggleInherit = (id: string) =>
    setInheritsFrom((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setErr('');
    try {
      await api.createGoal({
        title: title.trim(),
        timeline_branch: branch.trim() || 'main',
        era: era.trim() || undefined,
        owner_agent: owner || undefined,
        inherits_from: inheritsFrom.length > 0 ? inheritsFrom : undefined,
        parent_goal: parentGoal || undefined,
        body: body.trim() || undefined,
      });
      await onCreated();
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'CREATE_FAILED');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalFrame title={t('createGoalTitle')} palette={palette} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3 text-xs font-mono-geek">
        {err && (
          <div className="p-2 border" style={{ borderColor: cfg.danger, color: '#fb7185' }}>
            ERR: {err}
          </div>
        )}
        <label className="block space-y-1">
          <span style={{ color: cfg.textMuted }}>{t('goalTitleLabel')}</span>
          <input required autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('goalTitlePlaceholder')} className="w-full px-2.5 py-2 border outline-none font-sans-geek" style={inputStyle} />
        </label>

        <div className="grid grid-cols-3 gap-2">
          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>BRANCH</span>
            <input value={branch} onChange={(e) => setBranch(e.target.value)} className="w-full px-2 py-1.5 border outline-none" style={inputStyle} />
          </label>
          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>ERA</span>
            <input value={era} onChange={(e) => setEra(e.target.value)} className="w-full px-2 py-1.5 border outline-none" style={inputStyle} />
          </label>
          <label className="block space-y-1">
            <span style={{ color: cfg.textMuted }}>OWNER</span>
            <select value={owner} onChange={(e) => setOwner(e.target.value)} className="w-full px-2 py-1.5 border outline-none" style={inputStyle}>
              <option value="" className={optCls}>none</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id} className={optCls}>@{a.id}</option>
              ))}
            </select>
          </label>
        </div>

        <label className="block space-y-1">
          <span style={{ color: cfg.textMuted }}>PARENT_GOAL (TREE)</span>
          <select value={parentGoal} onChange={(e) => setParentGoal(e.target.value)} className="w-full px-2 py-1.5 border outline-none" style={inputStyle}>
            <option value="" className={optCls}>{t('rootProjectOption')}</option>
            {orderedGoals.map((g) => (
              <option key={g.id} value={g.id} className={optCls}>{formatGoalOptionLabel(g)}</option>
            ))}
          </select>
        </label>

        {orderedGoals.length > 0 && (
          <div className="space-y-1">
            <span style={{ color: cfg.textMuted }}>{t('inheritsFromHint')}</span>
            <div className="flex flex-wrap gap-1.5">
              {orderedGoals.map((g) => {
                const sel = inheritsFrom.includes(g.id);
                return (
                  <button
                    type="button"
                    key={g.id}
                    onClick={() => toggleInherit(g.id)}
                    className="px-2 py-1 border cursor-pointer"
                    style={{
                      borderColor: sel ? cfg.accent : cfg.border,
                      backgroundColor: sel ? cfg.accentSoft : cfg.rootBg,
                      color: sel ? cfg.accentText : cfg.textMuted,
                    }}
                  >
                    {g.id}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <label className="block space-y-1">
          <span style={{ color: cfg.textMuted }}>DESCRIPTION</span>
          <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} className="w-full px-2.5 py-2 border outline-none font-sans-geek" style={inputStyle} />
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 border cursor-pointer" style={{ borderColor: cfg.border, color: cfg.textMuted }}>
            {t('cancel')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-1.5 border font-bold cursor-pointer"
            style={{ borderColor: cfg.accent, backgroundColor: cfg.accent, color: cfg.accentContrast }}
          >
            {saving ? t('writing') : t('commitGoal')}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
};

interface PromptModalProps {
  issues: ValidationIssue[];
  dispatches: DispatchRecord[];
  palette: G4Palette;
  onClose: () => void;
}

export const PromptInspectModal: React.FC<PromptModalProps> = ({
  issues,
  dispatches,
  palette,
  onClose,
}) => {
  const { lang, t } = useI18n();
  const [tab, setTab] = useState<'prompt' | 'snippet' | 'validate' | 'dispatches'>('prompt');
  const [promptData, setPromptData] = useState<{
    protocol_prompt: string;
    agents_snippet: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const cfg = G4_PALETTES[palette];

  useEffect(() => {
    api.getPrompt().then(setPromptData).catch(() => {});
  }, []);

  const currentText =
    tab === 'prompt'
      ? promptData?.protocol_prompt || 'loading...'
      : promptData?.agents_snippet || 'loading...';

  const copyText = async () => {
    await navigator.clipboard.writeText(currentText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <ModalFrame title="PROTOCOL_SPEC // VALIDATOR // AUTO_CLAIM_LOG" palette={palette} onClose={onClose} wide>
      <div className="space-y-3 font-mono-geek text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'prompt', label: 'AGENT_PROMPT.md' },
                { id: 'snippet', label: 'AGENTS.md' },
                { id: 'validate', label: `VALIDATE(${issues.length})` },
                { id: 'dispatches', label: `DISPATCHES(${dispatches.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className="px-2.5 py-1 border cursor-pointer"
                style={{
                  borderColor: tab === t.id ? cfg.accent : cfg.border,
                  backgroundColor: tab === t.id ? cfg.accentSoft : cfg.rootBg,
                  color: tab === t.id ? cfg.accentText : cfg.textMuted,
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {(tab === 'prompt' || tab === 'snippet') && (
            <button
              onClick={copyText}
              className="inline-flex items-center gap-1 px-2.5 py-1 border font-bold cursor-pointer"
              style={{ borderColor: cfg.accent, color: cfg.accentContrast, backgroundColor: cfg.accent }}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? t('copied') : t('copy')}
            </button>
          )}
        </div>

        {(tab === 'prompt' || tab === 'snippet') && (
          <pre
            className="max-h-[60vh] overflow-auto p-3.5 border whitespace-pre-wrap leading-relaxed"
            style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
          >
            {currentText}
          </pre>
        )}

        {tab === 'validate' && (
          <div className="max-h-[60vh] overflow-auto space-y-2">
            {issues.length === 0 ? (
              <div
                className="p-6 text-center border"
                style={{ borderColor: `${cfg.success}66`, color: '#34d399', backgroundColor: `${cfg.success}12` }}
              >
                [OK] ALL_FILES_VALID // 0 ERRORS
              </div>
            ) : (
              issues.map((iss, idx) => (
                <div
                  key={idx}
                  className="p-2.5 border"
                  style={{
                    borderColor: iss.severity === 'error' ? cfg.danger : cfg.accent,
                    color: iss.severity === 'error' ? '#fb7185' : cfg.accentText,
                    backgroundColor: cfg.rootBg,
                  }}
                >
                  <div className="font-bold">
                    [{iss.severity.toUpperCase()}] {iss.file}
                  </div>
                  <div className="mt-1">{iss.message}</div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'dispatches' && (
          <div className="max-h-[60vh] overflow-auto space-y-1.5">
            {dispatches.length === 0 ? (
              <div className="p-6 text-center border" style={{ borderColor: cfg.border, color: cfg.textMuted }}>
                [NO_DISPATCH_EVENTS_YET]
              </div>
            ) : (
              dispatches.map((d) => (
                <div
                  key={d.id}
                  className="p-2.5 border flex justify-between gap-2"
                  style={{ borderColor: cfg.border, backgroundColor: cfg.rootBg }}
                >
                  <div>
                    <div className="font-bold">
                      {d.id} :: {d.task_id} -&gt; @{d.agent_id}
                    </div>
                    <div style={{ color: cfg.textMuted }}>
                      method={d.method} status={d.status} {d.error ? `err=${d.error}` : ''}
                    </div>
                  </div>
                  <span style={{ color: cfg.textMuted }}>
                    {new Date(d.triggered_at).toLocaleTimeString(lang === 'en' ? 'en-US' : 'zh-CN')}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </ModalFrame>
  );
};

const ModalFrame: React.FC<{
  title: string;
  palette: G4Palette;
  wide?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, palette, wide, onClose, children }) => {
  const cfg = G4_PALETTES[palette];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
      <div
        className={`w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} border shadow-2xl overflow-hidden`}
        style={{ backgroundColor: cfg.panelBg, borderColor: cfg.borderStrong, color: cfg.textPrimary }}
      >
        <div
          className="flex items-center justify-between px-4 py-2.5 border-b font-mono-geek text-xs"
          style={{ backgroundColor: cfg.panelBgAlt, borderColor: cfg.border }}
        >
          <span className="font-bold" style={{ color: cfg.accentText }}>
            {title}
          </span>
          <button
            onClick={onClose}
            className="p-1 border cursor-pointer hover:bg-white/10"
            style={{ borderColor: cfg.border }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
};
