import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/features/library/server/actions', () => ({
  assignSpecAgent: vi.fn(),
  resetSpecNodeSwitch: vi.fn(),
  setSpecNodeSwitch: vi.fn(),
}));

import type { SpecFlowPageData } from '@/features/library/server/speckit-flow';
import { SpecFlowView } from './spec-flow-view';

type Row = SpecFlowPageData['flow']['rows'][number];
const base = {
  enabled: true,
  source: 'implicit',
  observed: [] as string[],
  assigned: { agent: null, source: 'none' },
  hasOverride: false,
} satisfies Partial<Row>;

const core = (key: string, status: Row['status']): Row =>
  ({ ...base, key, kind: 'core', label: key, status, command: `speckit.${key}`, anchor: key as never }) as Row;

const data: SpecFlowPageData = {
  workspaceId: 'demo',
  featureId: '001-login',
  context: '',
  agents: ['kiro', 'cursor', 'hermes'],
  untestedAgents: ['hermes'],
  flow: {
    feature: { id: '001-login', name: 'Login', stage: 'plan', tasksDone: 2, tasksTotal: 8 },
    workflow: null,
    nextRequired: 'tasks',
    skipClarify: false,
    observedFlow: [],
    flowAssignment: { agent: null, source: 'none' },
    rows: [
      core('specify', 'done'),
      core('clarify', 'done'),
      core('plan', 'done'),
      {
        ...base,
        key: 'hook:after:plan:review:speckit.review.run',
        kind: 'hook',
        label: 'review',
        extension: 'review',
        command: 'speckit.review.run',
        side: 'after',
        anchor: 'plan',
        specKitEnabled: true,
        optional: false,
        status: null,
        source: 'default',
        hasOverride: true,
      } as Row,
      core('tasks', 'not_started'),
      core('implement', 'not_started'),
      core('converge', 'not_started'),
    ],
  },
};

describe('SpecFlowView', () => {
  const html = renderToStaticMarkup(createElement(SpecFlowView, { data, chat: createElement('p', null, 'chat') }));

  it('keeps the data attributes of the flow rows', () => {
    expect(html).toContain('data-page="spec-flow"');
    for (const key of ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge']) expect(html).toContain(`data-node-key="${key}"`);
    expect(html).toContain('data-node-kind="core"');
    expect(html).toContain('data-node-kind="hook"');
    expect(html).toContain('data-node-key="hook:after:plan:review:speckit.review.run"');
    expect(html).toContain('data-enabled="true"');
  });

  it('renders a stepper of the seven steps with their state', () => {
    expect(html).toContain('data-stepper');
    for (const step of ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge', 'done']) expect(html).toContain(`data-step="${step}"`);
    expect(html).toContain('data-step="tasks" data-step-state="next"');
    expect(html).toContain('data-step="plan" data-step-state="done"');
  });

  it('shows the hooks count on the core step and nests the hook inside it', () => {
    expect(html).toContain('1 hook');
    const planRow = html.slice(html.indexOf('id="step-plan"'), html.indexOf('id="step-tasks"'));
    expect(planRow).toContain('data-node-key="hook:after:plan:review:speckit.review.run"');
  });

  it('says where an on comes from and shows tasks progress', () => {
    expect(html).toContain('on (not set)');
    expect(html).toContain('on (default)');
    expect(html).toContain('tasks 2 / 8');
    expect(html).toContain('data-tasks-progress');
  });

  it('keeps the chat on the right', () => {
    expect(html.indexOf('aria-label="Spec Kit flow"')).toBeLessThan(html.indexOf('aria-label="Chat with an agent"'));
    expect(html).toContain('<p>chat</p>');
  });
});
