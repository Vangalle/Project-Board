import React, { useMemo, useState } from 'react';
import { ArrowRight, FileText, Info, Send, Terminal } from 'lucide-react';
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

const KIND_ZH: Record<CommKind, string> = {
  handoff: '任务交接',
  claim_request: '分配通知',
  claim_ack: '认领回执',
  update: '进度同步',
  question: '协作提问',
  review: '代码评审',
  blocker: '阻塞告警',
};

export const CommsPanel: React.FC<Props> = ({
  comms,
  agents,
  tasks,
  palette,
  onPostComm,
  onSelectTask,
}) => {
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
              什么是「协作消息」？
            </span>{' '}
            这是多 Agent 之间以真实 Markdown 文件（<code className="font-mono-geek">.pboard/comms/*.md</code>）作为介质的留言板：每次在看板分配任务、Agent 认领回执、跨 Agent 交接上下文（例如后端写完 API 通知前端）、或者 Merge Agent 合并分支后，都会自动在这里留下可追溯的文件记录；你也可以在右侧手动给指定 Agent 留指令。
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
                { id: 'all', label: `全部 (${comms.length})` },
                { id: 'handoff', label: '任务交接 / 同步' },
                { id: 'claim', label: '分配与认领回执' },
                { id: 'blocker', label: '阻塞 / 提问 / 评审' },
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
          <span style={{ color: cfg.textMuted }}>{visibleComms.length} 条文件记录</span>
        </div>

        {visibleComms.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: cfg.textMuted }}>
            当前筛选下暂无协作消息文件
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
                    {c.to_agent === '*' ? '全体广播 (@*)' : `@${c.to_agent}`}
                  </span>
                  <span
                    className="text-[10px] px-1.5 py-0.2 border"
                    style={{
                      borderColor: `${cfg.accent}66`,
                      color: cfg.accentText,
                      backgroundColor: cfg.accentSoft,
                    }}
                  >
                    {KIND_ZH[c.kind] || c.kind}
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
          给 Agent 写协作留言（落盘 .md）
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="space-y-1">
            <span style={{ color: cfg.textMuted }}>发送方 FROM</span>
            <select
              value={fromAgent}
              onChange={(e) => setFromAgent(e.target.value)}
              className="w-full px-2 py-1.5 border outline-none"
              style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
            >
              <option value="user" className={optCls}>@user (人类主管)</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id} className={optCls}>@{a.id}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span style={{ color: cfg.textMuted }}>接收方 TO</span>
            <select
              value={toAgent}
              onChange={(e) => setToAgent(e.target.value)}
              className="w-full px-2 py-1.5 border outline-none"
              style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
            >
              <option value="*" className={optCls}>@* (全体广播)</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id} className={optCls}>@{a.id}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="space-y-1">
            <span style={{ color: cfg.textMuted }}>消息类型</span>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as CommKind)}
              className="w-full px-2 py-1.5 border outline-none"
              style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
            >
              <option value="handoff" className={optCls}>任务交接 handoff</option>
              <option value="update" className={optCls}>进度同步 update</option>
              <option value="question" className={optCls}>协作提问 question</option>
              <option value="review" className={optCls}>代码评审 review</option>
              <option value="blocker" className={optCls}>阻塞告警 blocker</option>
            </select>
          </label>
          <label className="space-y-1">
            <span style={{ color: cfg.textMuted }}>关联任务</span>
            <select
              value={taskId}
              onChange={(e) => setTaskId(e.target.value)}
              className="w-full px-2 py-1.5 border outline-none"
              style={{ backgroundColor: cfg.rootBg, borderColor: cfg.border, color: cfg.textPrimary }}
            >
              <option value="" className={optCls}>无关联</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id} className={optCls}>{t.id}</option>
              ))}
            </select>
          </label>
        </div>

        <label className="space-y-1 flex-1 flex flex-col">
          <span style={{ color: cfg.textMuted }}>消息正文 (MARKDOWN)</span>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={7}
            placeholder="例如：后端 API 已就绪，接口定义见 internal/server/handlers.go，请前端 Agent 接手对接..."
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
          {submitting ? '写入中...' : '发送并写入 comms/'}
        </button>
      </form>
    </div>
  );
};
