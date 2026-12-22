import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildFlowNodes,
  coreStatus,
  effectiveAssignment,
  effectiveSwitch,
  FLOW_CORE_STEPS,
  nextRequiredNode,
  observeAgents,
  pickWorkflow,
  readExtensionHooks,
  readSpecFlow,
  readWorkflows,
  resolveFlow,
  specChatContext,
  specFileOf,
  specHeadlineAgent,
  type SessionFact,
} from './flow.js';

let repo: string;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'acc-flow-'));
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

function write(file: string, text: string): void {
  const target = join(repo, file);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, text);
}

const EXTENSIONS = `
installed: [git, red-team]
hooks:
  before_constitution:
    - { extension: git, command: speckit.git.initialize, enabled: true, optional: false }
  before_plan:
    - { extension: git, command: speckit.git.commit, enabled: true, optional: true, priority: 10 }
    - { extension: red-team, command: speckit.red-team.run, enabled: false, optional: true, priority: 20, description: Run the red team }
  after_plan:
    - { extension: security-review, command: speckit.security-review.plan, enabled: true, optional: false }
  after_tasks:
    - { extension: git, command: speckit.git.commit, enabled: true, optional: true }
  after_checklist:
    - { extension: qa, command: speckit.qa.run, enabled: true, optional: true }
`;

const WORKFLOW = `
workflow: { id: eshop-e2e, name: eShop E2E }
steps:
  - { id: specify, command: speckit.specify }
  - { id: review-spec, type: gate, message: Approve the spec }
  - { id: clarify, command: speckit.clarify }
  - { id: red-team, command: speckit.red-team.run }
  - { id: review-red-team, type: gate, message: Approve planning }
  - { id: plan, command: speckit.plan }
  - { id: tasks, command: speckit.tasks }
  - { id: analyze, command: speckit.analyze }
  - { id: implement, command: speckit.implement }
`;

const BUNDLED = `
workflow: { id: speckit, name: Full SDD Cycle }
steps:
  - { id: specify, command: speckit.specify }
  - { id: plan, command: speckit.plan }
`;

function installFlowFiles(): void {
  write('.specify/extensions.yml', EXTENSIONS);
  write('.specify/workflows/eshop-e2e/workflow.yml', WORKFLOW);
  write('.specify/workflows/speckit/workflow.yml', BUNDLED);
  write(
    '.specify/workflows/workflow-registry.json',
    JSON.stringify({ workflows: { speckit: { source: 'bundled' }, 'eshop-e2e': { source: '.specify/workflows/eshop-e2e' } } })
  );
}

const labels = (nodes: { kind: string; label: string }[]) => nodes.map((node) => `${node.kind}:${node.label}`);

describe('core steps', () => {
  it('are six, in a fixed order, and done is not one of them', () => {
    expect(FLOW_CORE_STEPS).toEqual(['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge']);
    expect(labels(buildFlowNodes([], null))).toEqual(FLOW_CORE_STEPS.map((step) => `core:${step}`));
  });

  it('take their status from the stage', () => {
    expect(coreStatus('plan')).toEqual({
      specify: 'done',
      clarify: 'done',
      plan: 'done',
      tasks: 'not_started',
      implement: 'not_started',
      converge: 'not_started',
    });
    expect(coreStatus('implement').implement).toBe('running');
    expect(Object.values(coreStatus('done')).every((status) => status === 'done')).toBe(true);
    expect(Object.values(coreStatus(undefined)).every((status) => status === 'not_started')).toBe(true);
  });
});

describe('extension hooks', () => {
  it('read only the points that hang on a core step, by priority, with the Spec Kit flags', () => {
    installFlowFiles();
    const hooks = readExtensionHooks(repo);
    expect(hooks.map((hook) => `${hook.side}:${hook.anchor}:${hook.command}`)).toEqual([
      'before:plan:speckit.git.commit',
      'before:plan:speckit.red-team.run',
      'after:plan:speckit.security-review.plan',
      'after:tasks:speckit.git.commit',
    ]);
    const redTeam = hooks.find((hook) => hook.extension === 'red-team');
    expect(redTeam).toMatchObject({ enabled: false, optional: true, description: 'Run the red team' });
  });

  it('are empty without extensions.yml', () => {
    expect(readExtensionHooks(repo)).toEqual([]);
  });

  it('sit just above (before) and just below (after) their core step', () => {
    write('.specify/extensions.yml', EXTENSIONS);
    const nodes = buildFlowNodes(readExtensionHooks(repo), null);
    const text = nodes.map((node) => (node.kind === 'hook' ? `${node.side}_${node.anchor}` : node.label));
    expect(text).toEqual(['specify', 'clarify', 'before_plan', 'before_plan', 'plan', 'after_plan', 'tasks', 'after_tasks', 'implement', 'converge']);
    const hook = nodes.find((node) => node.kind === 'hook');
    expect(hook?.key).toBe('hook:before:plan:git:speckit.git.commit');
    expect(hook?.specKitEnabled).toBe(true);
  });
});

describe('workflow steps', () => {
  it('prefer a workflow that is not the bundled one, and ignore a workflow with nothing extra', () => {
    installFlowFiles();
    const picked = pickWorkflow(readWorkflows(repo));
    expect(picked?.id).toBe('eshop-e2e');
    expect(pickWorkflow(readWorkflows(repo).filter((workflow) => workflow.bundled))).toBeNull();
  });

  it('show an inserted step between its neighbours, with its gates, and leave the core order alone', () => {
    installFlowFiles();
    const nodes = buildFlowNodes([], pickWorkflow(readWorkflows(repo)));
    expect(labels(nodes)).toEqual([
      'core:specify',
      'gate:review-spec',
      'core:clarify',
      'extra:red-team',
      'gate:review-red-team',
      'core:plan',
      'core:tasks',
      'extra:analyze',
      'core:implement',
      'core:converge',
    ]);
    expect(nodes.find((node) => node.label === 'red-team')?.key).toBe('workflow:eshop-e2e:red-team');
  });

  it('are not shown twice when the same command is already a hook', () => {
    installFlowFiles();
    const nodes = buildFlowNodes(readExtensionHooks(repo), pickWorkflow(readWorkflows(repo)));
    const redTeam = nodes.filter((node) => node.command === 'speckit.red-team.run');
    expect(redTeam).toHaveLength(1);
    expect(redTeam[0]).toMatchObject({ kind: 'extra', hookNote: 'before_plan' });
    // The other hooks stay where Spec Kit puts them.
    expect(nodes.filter((node) => node.kind === 'hook').map((node) => node.key)).toContain('hook:before:plan:git:speckit.git.commit');
    const order = labels(nodes);
    expect(order.indexOf('extra:red-team')).toBeLessThan(order.indexOf('core:plan'));
    expect(order.indexOf('extra:red-team')).toBeGreaterThan(order.indexOf('core:clarify'));
  });
});

describe('on and off', () => {
  const nodes = buildFlowNodes([], null);

  it('use the spec override, else the Settings default, else on', () => {
    expect(effectiveSwitch('clarify', {}, {})).toEqual({ enabled: true, source: 'implicit' });
    expect(effectiveSwitch('clarify', { clarify: 'off' }, {})).toEqual({ enabled: false, source: 'default' });
    expect(effectiveSwitch('clarify', { clarify: 'off' }, { clarify: 'on' })).toEqual({ enabled: true, source: 'override' });
    expect(effectiveSwitch('clarify', { clarify: 'on' }, { clarify: 'off' })).toEqual({ enabled: false, source: 'override' });
  });

  it('a spec without an override follows a changed default, a spec with one does not', () => {
    const own = { clarify: 'on' as const };
    const before = resolveFlow(nodes, { clarify: 'on' }, {});
    const after = resolveFlow(nodes, { clarify: 'off' }, {});
    expect(before.find((node) => node.key === 'clarify')?.enabled).toBe(true);
    expect(after.find((node) => node.key === 'clarify')?.enabled).toBe(false);
    expect(resolveFlow(nodes, { clarify: 'off' }, own).find((node) => node.key === 'clarify')?.enabled).toBe(true);
  });

  it('returns to the default when the override is removed', () => {
    const overrides: Record<string, 'on' | 'off'> = { clarify: 'off' };
    expect(resolveFlow(nodes, {}, overrides).find((node) => node.key === 'clarify')).toMatchObject({ enabled: false, source: 'override' });
    delete overrides.clarify;
    expect(resolveFlow(nodes, { clarify: 'on' }, overrides).find((node) => node.key === 'clarify')).toMatchObject({ enabled: true, source: 'default' });
  });

  it('skips a step that is off when it names the next required step', () => {
    const flow = resolveFlow(nodes, {}, { plan: 'off' });
    expect(nextRequiredNode(flow, 'clarify')?.key).toBe('tasks');
    expect(nextRequiredNode(flow, 'specify')?.key).toBe('clarify');
    expect(nextRequiredNode(flow, 'done')).toBeNull();
  });
});

describe('assignment', () => {
  it('uses the step, then the whole flow, then none', () => {
    expect(effectiveAssignment('plan', { plan: 'claude', '': 'kiro' })).toEqual({ agent: 'claude', source: 'step' });
    expect(effectiveAssignment('tasks', { plan: 'claude', '': 'kiro' })).toEqual({ agent: 'kiro', source: 'flow' });
    expect(effectiveAssignment('tasks', {})).toEqual({ agent: null, source: 'none' });
  });
});

describe('observed agents', () => {
  const session = (id: string, tool: string, files: string[], specFeature: string | null = null): SessionFact => ({ id, tool, specFeature, files });
  const base = { featureId: '001-login', stage: 'implement' as const, hasClarifications: false, hasConvergence: false };

  it('reads the feature out of file paths, relative or absolute, and not out of .kiro/specs', () => {
    expect(specFileOf('specs/001-login/spec.md', '001-login')).toBe('spec.md');
    expect(specFileOf('/Users/me/app/specs/001-login/contracts/api.yaml', '001-login')).toBe('contracts/api.yaml');
    expect(specFileOf('specs/001-login-2/spec.md', '001-login')).toBeNull();
    expect(specFileOf('.kiro/specs/001-login/design.md', '001-login')).toBeNull();
  });

  it('finds a session by the files it edited under specs/<feature>/ and puts it on the step of the file', () => {
    const result = observeAgents({
      ...base,
      sessions: [
        session('a', 'kiro', ['specs/001-login/spec.md']),
        session('b', 'cursor', ['specs/001-login/plan.md', 'specs/001-login/data-model.md']),
        session('c', 'kiro', ['specs/001-login/tasks.md']),
        session('d', 'cursor', ['specs/002-other/spec.md']),
      ],
    });
    expect(result.flow).toEqual(['cursor', 'kiro']);
    expect(result.steps).toEqual({ specify: ['kiro'], plan: ['cursor'], tasks: ['kiro'] });
    expect(result.sessionIds).toEqual(['a', 'b', 'c']);
  });

  it('adds clarify to spec.md and converge to tasks.md only when the spec has those sections', () => {
    const result = observeAgents({
      ...base,
      hasClarifications: true,
      hasConvergence: true,
      sessions: [session('a', 'kiro', ['specs/001-login/spec.md', 'specs/001-login/tasks.md'])],
    });
    expect(Object.keys(result.steps).sort()).toEqual(['clarify', 'converge', 'specify', 'tasks']);
  });

  it('links a session by spec_feature and keeps it on the flow when no step fits', () => {
    const result = observeAgents({ ...base, stage: 'plan', sessions: [session('a', 'codex', ['src/app.ts'], '001-login')] });
    expect(result.flow).toEqual(['codex']);
    expect(result.steps).toEqual({});
  });

  it('counts code edits as implement only once the spec reached implement, and only for a session of this spec', () => {
    const files = ['src/app.ts', 'specs/001-login/tasks.md'];
    expect(observeAgents({ ...base, sessions: [session('a', 'kiro', files)] }).steps).toEqual({ tasks: ['kiro'], implement: ['kiro'] });
    expect(observeAgents({ ...base, stage: 'plan', sessions: [session('a', 'kiro', files)] }).steps).toEqual({ tasks: ['kiro'] });
    expect(observeAgents({ ...base, sessions: [session('b', 'kiro', ['src/app.ts'])] }).flow).toEqual([]);
  });
});

describe('readSpecFlow', () => {
  function feature(): void {
    write('specs/001-login/spec.md', '# Feature Specification: Login\n\n## Requirements\n');
    write('specs/001-login/plan.md', '# Plan\n');
    write('specs/001-login/tasks.md', '# Tasks\n- [ ] T001 a\n- [ ] T002 b\n');
  }
  const sessions: SessionFact[] = [{ id: 's1', tool: 'cursor', specFeature: null, files: ['specs/001-login/plan.md'] }];
  const base = { featureId: '001-login', defaults: {}, overrides: {}, assignments: {}, sessions };

  it('puts the stage, the next required step, observed agents and the skipped-clarify note on one screen model', () => {
    installFlowFiles();
    feature();
    const flow = readSpecFlow({ ...base, repoPath: repo, assignments: { '': 'kiro', tasks: 'codex' } });
    expect(flow.feature).toMatchObject({ id: '001-login', name: 'Login', stage: 'tasks', tasksTotal: 2, tasksDone: 0 });
    expect(flow.workflow?.id).toBe('eshop-e2e');
    expect(flow.nextRequired).toBe('workflow:eshop-e2e:analyze');
    expect(flow.skipClarify).toBe(true);
    expect(flow.observedFlow).toEqual(['cursor']);
    expect(flow.flowAssignment).toEqual({ agent: 'kiro', source: 'flow' });
    const row = (key: string) => flow.rows.find((item) => item.key === key);
    expect(row('plan')).toMatchObject({ sessionIds: ['s1'], status: 'done', observed: ['cursor'], assigned: { agent: 'kiro', source: 'flow' } });
    expect(row('tasks')?.assigned).toEqual({ agent: 'codex', source: 'step' });
    expect(row('implement')).toMatchObject({ status: 'not_started', enabled: true, source: 'implicit' });
    expect(row('workflow:eshop-e2e:red-team')).toMatchObject({ kind: 'extra', status: 'done' });
  });

  it('marks a step that is off, does not count it as not done, and keeps the stage', () => {
    feature();
    const flow = readSpecFlow({ ...base, repoPath: repo, defaults: { implement: 'off' }, overrides: { clarify: 'off' } });
    expect(flow.rows.find((item) => item.key === 'implement')).toMatchObject({ enabled: false, source: 'default', hasOverride: false });
    expect(flow.rows.find((item) => item.key === 'clarify')).toMatchObject({ enabled: false, source: 'override', hasOverride: true });
    expect(flow.feature?.stage).toBe('tasks');
    expect(flow.nextRequired).toBe('converge');
  });

  it('reads no feature for a feature id that is a path', () => {
    feature();
    write('outside/spec.md', '# Feature Specification: Secret\n');
    for (const featureId of ['../outside', '..', '001-login/..', '/etc', 'a/b', '']) {
      expect(readSpecFlow({ ...base, featureId, repoPath: repo, sessions: [] }).feature).toBeNull();
    }
  });

  it('has no feature and no next step when the folder is missing', () => {
    const flow = readSpecFlow({ ...base, repoPath: repo, sessions: [] });
    expect(flow.feature).toBeNull();
    expect(flow.rows.map((item) => item.label)).toEqual([...FLOW_CORE_STEPS]);
  });
});

describe('specChatContext', () => {
  it('tells the agent the stage, every node with its switch, the agents, and not to edit Spec Kit files', () => {
    installFlowFiles();
    write('specs/001-login/spec.md', '# Login\n');
    write('specs/001-login/plan.md', '# Plan\n');
    const flow = readSpecFlow({
      repoPath: repo,
      featureId: '001-login',
      defaults: {},
      overrides: { clarify: 'off' },
      assignments: { '': 'kiro' },
      sessions: [{ id: 's', tool: 'cursor', specFeature: null, files: ['specs/001-login/plan.md'] }],
    });
    const text = specChatContext({ workspaceId: 'app', featureId: '001-login', flow });
    expect(text).toContain('Workspace: app. Spec Kit feature: 001-login');
    expect(text).toContain('Stage inferred from specs/001-login/: plan');
    expect(text).toContain('- step: clarify - off; own choice for this spec');
    expect(text).toContain('- extension before plan: git (speckit.git.commit) - on; not set, on; Spec Kit enabled; optional');
    expect(text).toContain('- workflow step: red-team (speckit.red-team.run)');
    expect(text).toContain('- approval gate: review-spec');
    expect(text).toContain('Agents seen on this spec: cursor. Assigned to the whole flow: kiro.');
    expect(text).toContain('Do not edit .specify/ or specs/ because of ACC settings alone');
  });
});

describe('specHeadlineAgent', () => {
  const sessions = [
    { id: 'a', tool: 'kiro', startedAt: '2026-01-01T00:00:00Z' },
    { id: 'b', tool: 'cursor', startedAt: '2026-01-02T00:00:00Z' },
    { id: 'c', tool: 'codex', startedAt: '2026-01-03T00:00:00Z' },
  ];
  it('prefers the flow assignment', () => {
    expect(specHeadlineAgent({ '': 'claude' }, sessions, ['a', 'b'])).toEqual({ agent: 'claude', source: 'assigned' });
  });
  it('falls back to the latest linked session and ignores unlinked ones', () => {
    expect(specHeadlineAgent({ 'core:plan': 'kiro' }, sessions, ['a', 'b'])).toEqual({ agent: 'cursor', source: 'session' });
  });
  it('is null with nothing assigned or linked', () => {
    expect(specHeadlineAgent({}, sessions, [])).toBeNull();
  });
});
