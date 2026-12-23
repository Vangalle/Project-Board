import type { Goal, Task } from '../types';

/** Orders goals in depth-first hierarchical order (parent followed by nested children). */
export function orderGoalsTree(goals: Goal[]): Goal[] {
  const byId = new Map<string, Goal>();
  const children = new Map<string, Goal[]>();
  const roots: Goal[] = [];

  for (const g of goals) byId.set(g.id, g);
  for (const g of goals) {
    if (g.parent_goal && g.parent_goal !== g.id && byId.has(g.parent_goal)) {
      const list = children.get(g.parent_goal) || [];
      list.push(g);
      children.set(g.parent_goal, list);
    } else {
      roots.push(g);
    }
  }

  const out: Goal[] = [];
  const visited = new Set<string>();
  const walk = (g: Goal) => {
    if (visited.has(g.id)) return;
    visited.add(g.id);
    out.push(g);
    for (const ch of children.get(g.id) || []) walk(ch);
  };

  for (const r of roots) walk(r);
  for (const g of goals) walk(g);
  return out;
}

/** Orders tasks in depth-first hierarchical order (parent task followed by child sub-tasks). */
export function orderTasksTree(tasks: Task[]): Task[] {
  const byId = new Map<string, Task>();
  const children = new Map<string, Task[]>();
  const roots: Task[] = [];

  for (const t of tasks) byId.set(t.id, t);
  for (const t of tasks) {
    if (t.parent_task && t.parent_task !== t.id && byId.has(t.parent_task)) {
      const list = children.get(t.parent_task) || [];
      list.push(t);
      children.set(t.parent_task, list);
    } else {
      roots.push(t);
    }
  }

  const out: Task[] = [];
  const visited = new Set<string>();
  const walk = (t: Task) => {
    if (visited.has(t.id)) return;
    visited.add(t.id);
    out.push(t);
    for (const ch of children.get(t.id) || []) walk(ch);
  };

  for (const r of roots) walk(r);
  for (const t of tasks) walk(t);
  return out;
}

/** Returns rootId plus all descendant goal IDs (cycle-safe). */
export function getGoalSubtreeIds(goals: Goal[], rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const g of goals) {
    if (g.parent_goal && g.parent_goal !== g.id) {
      const list = children.get(g.parent_goal) || [];
      list.push(g.id);
      children.set(g.parent_goal, list);
    }
  }
  const set = new Set<string>();
  const q = [rootId];
  while (q.length > 0) {
    const cur = q.shift()!;
    if (set.has(cur)) continue;
    set.add(cur);
    for (const ch of children.get(cur) || []) q.push(ch);
  }
  return set;
}

/** Returns rootId plus all descendant task IDs (cycle-safe). */
export function getTaskSubtreeIds(tasks: Task[], rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const t of tasks) {
    if (t.parent_task && t.parent_task !== t.id) {
      const list = children.get(t.parent_task) || [];
      list.push(t.id);
      children.set(t.parent_task, list);
    }
  }
  const set = new Set<string>();
  const q = [rootId];
  while (q.length > 0) {
    const cur = q.shift()!;
    if (set.has(cur)) continue;
    set.add(cur);
    for (const ch of children.get(cur) || []) q.push(ch);
  }
  return set;
}

export function formatGoalOptionLabel(g: Goal): string {
  const d = g.depth || 0;
  const prefix = d > 0 ? `${'\u00A0\u00A0'.repeat(d)}└─ ` : '';
  return `${prefix}${g.id} // ${g.title}`;
}

export function formatTaskOptionLabel(t: Task): string {
  const d = t.depth || 0;
  const prefix = d > 0 ? `${'\u00A0\u00A0'.repeat(d)}└─ ` : '';
  return `${prefix}${t.id} // ${t.title}`;
}
