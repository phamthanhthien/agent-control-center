import type { WorkflowGraphData } from '@acc/server-client/browser';
export type WorkflowNode = WorkflowGraphData['nodes'][number];
export type Placed = WorkflowNode & { x: number; y: number; folded?: number };

export function layoutWorkflow(nodes: WorkflowNode[], expanded = false) {
  const groups = new Map<string | null, WorkflowNode[]>();
  for (const node of nodes) {
    const group = groups.get(node.parentId) ?? [];
    group.push(node);
    groups.set(node.parentId, group);
  }
  let lane = 0;
  const placed: Placed[] = [];
  function visit(parent: string | null, depth: number) {
    const group = groups.get(parent) ?? [];
    group.sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? '') || a.id.localeCompare(b.id));
    const finished = nodes.length > 30 && !expanded ? group.filter((n) => n.state === 'done' && !groups.has(n.id) && !n.alerts.length) : [];
    for (const n of group) {
      const fold = finished.length > 1 && finished.includes(n);
      if (fold && n !== finished[0]) continue;
      const start = lane;
      placed.push({ ...n, x: 16 + depth * 216, y: 36 + lane * 100, ...(fold ? { folded: finished.length } : {}) });
      visit(n.id, depth + 1);
      lane = Math.max(start + 1, lane);
    }
  }
  visit(null, 0);
  return placed;
}
