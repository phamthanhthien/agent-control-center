import { it, expect } from 'vitest';
import { layoutWorkflow, type WorkflowNode } from './workflow-layout';
const node = (id: string, parentId: string | null = null): WorkflowNode => ({
  id,
  parentId,
  role: null,
  agent: 'agent',
  kind: 'session',
  position: null,
  startedAt: id,
  endedAt: null,
  model: { requested: null, running: null },
  alerts: [],
  cost: null,
  state: 'done',
  branch: parentId ? id : null,
});
it('keeps parallel branches stable with their gates and queued work', () => {
  const nodes: WorkflowNode[] = [
    node('0'),
    node('2', '0'),
    node('1', '0'),
    { ...node('3', '1'), kind: 'gate', state: 'waiting' },
    { ...node('4', '2'), kind: 'queued', state: 'next' },
  ];
  const coords = () => layoutWorkflow(nodes).map((n) => [n.id, n.x, n.y]);
  const before = coords();
  expect(before).toEqual([
    ['0', 16, 36],
    ['1', 232, 36],
    ['3', 448, 36],
    ['2', 232, 136],
    ['4', 448, 136],
  ]);
  nodes[2]!.state = 'running';
  expect(coords()).toEqual(before);
});
it('only folds completed siblings above thirty and can expand them', () => {
  const nodes = [node('root'), ...Array.from({ length: 30 }, (_, i) => node(String(i), 'root'))];
  expect(layoutWorkflow([])).toEqual([]);
  expect(layoutWorkflow(nodes.slice(0, 30))).toHaveLength(30);
  expect(layoutWorkflow(nodes)[1]?.folded).toBe(30);
  expect(layoutWorkflow(nodes, true)).toHaveLength(31);
});
