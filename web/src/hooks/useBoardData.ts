import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type {
  BoardSnapshot,
  DispatchRecord,
  LiveEventToast,
  SwimlaneGroupBy,
  SwimlaneView,
  TimelineGraph,
  TreeGraph,
} from '../types';

export interface BoardState {
  snapshot: BoardSnapshot | null;
  swimlanes: SwimlaneView | null;
  tree: TreeGraph | null;
  timeline: TimelineGraph | null;
  dispatches: DispatchRecord[];
  loading: boolean;
  error: string | null;
  sseConnected: boolean;
  toasts: LiveEventToast[];
  groupBy: SwimlaneGroupBy;
  setGroupBy: (g: SwimlaneGroupBy) => void;
  refreshAll: () => Promise<void>;
  pushToast: (type: string, message: string) => void;
  dismissToast: (id: string) => void;
}

const EVENT_LABELS: Record<string, string> = {
  'task.assigned': '任务已分配，等待 Agent 自动认领',
  'task.claimed': 'Agent 已自动认领任务',
  'task.completed': '任务已完成',
  'task.created': '新建任务',
  'task.stalled': '任务超过 3 天未推进，已自动标为搁置',
  'goal.created': '新建分目标',
  'comm.posted': '收到新的 Agent 文件消息',
  'board.reloaded': '文件变更已实时同步',
};

export function useBoardData(): BoardState {
  const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null);
  const [swimlanes, setSwimlanes] = useState<SwimlaneView | null>(null);
  const [tree, setTree] = useState<TreeGraph | null>(null);
  const [timeline, setTimeline] = useState<TimelineGraph | null>(null);
  const [dispatches, setDispatches] = useState<DispatchRecord[]>([]);
  const [groupBy, setGroupBy] = useState<SwimlaneGroupBy>('goal');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [toasts, setToasts] = useState<LiveEventToast[]>([]);

  const groupByRef = useRef(groupBy);
  groupByRef.current = groupBy;

  const pushToast = useCallback((type: string, message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [{ id, type, message, timestamp: new Date().toISOString() }, ...prev].slice(0, 5));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [snap, swim, tr, tl, disp] = await Promise.all([
        api.getSnapshot(),
        api.getSwimlanes(groupByRef.current),
        api.getTree(),
        api.getTimeline(),
        api.getDispatches(),
      ]);
      // Defensive normalization so empty projects (0 goals/tasks/comms) never throw
      setSnapshot({
        ...snap,
        project: { ...snap.project, agents: snap.project?.agents || [] },
        goals: snap.goals || [],
        tasks: snap.tasks || [],
        comms: snap.comms || [],
        validation_issues: snap.validation_issues || [],
      });
      setSwimlanes({ ...swim, lanes: swim.lanes || [] });
      setTree(tr);
      setTimeline({
        ...tl,
        branches: tl.branches || [],
        eras: tl.eras || [],
        nodes: tl.nodes || [],
        edges: tl.edges || [],
      });
      setDispatches(disp.dispatches || []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '连接后端失败');
    } finally {
      setLoading(false);
    }
  }, []);

  // Re-fetch swimlanes immediately when groupBy changes
  useEffect(() => {
    api
      .getSwimlanes(groupBy)
      .then((sw) => setSwimlanes({ ...sw, lanes: sw.lanes || [] }))
      .catch(() => {});
  }, [groupBy]);

  // Initial load + SSE live subscription
  useEffect(() => {
    void refreshAll();

    let es: EventSource | null = null;
    let reconnectTimer: number | undefined;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      es = new EventSource('/api/v1/events');

      es.addEventListener('connected', () => {
        setSseConnected(true);
      });

      const eventNames = [
        'board.reloaded',
        'project.updated',
        'goal.created',
        'goal.updated',
        'goal.deleted',
        'task.created',
        'task.updated',
        'task.assigned',
        'task.claimed',
        'task.released',
        'task.completed',
        'task.deleted',
        'task.stalled',
        'comm.posted',
      ];

      eventNames.forEach((evName) => {
        es?.addEventListener(evName, (evt) => {
          void refreshAll();
          try {
            const parsed = JSON.parse((evt as MessageEvent).data || '{}');
            const label = EVENT_LABELS[evName];
            if (label) {
              const detail = [parsed.entity_id, parsed.agent_id ? `@${parsed.agent_id}` : '']
                .filter(Boolean)
                .join(' ');
              pushToast(evName, detail ? `${label} · ${detail}` : label);
            }
          } catch {
            // ignore
          }
        });
      });

      es.onerror = () => {
        setSseConnected(false);
        es?.close();
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [refreshAll, pushToast]);

  return {
    snapshot,
    swimlanes,
    tree,
    timeline,
    dispatches,
    loading,
    error,
    sseConnected,
    toasts,
    groupBy,
    setGroupBy,
    refreshAll,
    pushToast,
    dismissToast,
  };
}
