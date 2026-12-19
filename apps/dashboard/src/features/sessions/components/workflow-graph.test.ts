import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { WorkflowGraph } from './WorkflowGraph';
import type { WorkflowNode } from '../lib/workflow-layout';

it('names the workflow and links its sessions, worktree, approval and evidence', () => {
  const root: WorkflowNode = {
    id: 'chief',
    kind: 'session',
    role: 'chief',
    agent: 'claude',
    model: { requested: 'opus', running: null },
    position: 'chief',
    state: 'running',
    parentId: null,
    branch: null,
    alerts: [],
    cost: null,
    startedAt: null,
    endedAt: null,
  };
  const child: WorkflowNode = {
    ...root,
    id: 'worker',
    parentId: root.id,
    role: 'worker',
    state: 'waiting',
    branch: 'feat/ui',
    alerts: [{ id: 'a', kind: 'looping', severity: 'critical' }],
  };
  const html = renderToStaticMarkup(
    createElement(WorkflowGraph, { nodes: [root, child, { ...child, kind: 'gate', id: 'p', parentId: child.id, alerts: [], branch: null }] })
  );
  for (const text of [
    'Workflow: 1 running, 2 Waiting for you',
    'View as list',
    'requested opus, running default',
    '/sessions/worker',
    '/console?session=worker#changes',
    '/console?session=worker#permission-p',
    '/sessions/worker#alert-a',
    'aria-live="polite"',
  ])
    expect(html).toContain(text);
  expect(html).not.toMatch(/#[a-f0-9]{6}\b/i);
});
