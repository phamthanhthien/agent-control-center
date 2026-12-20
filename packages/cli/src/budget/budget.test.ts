import { execFileSync } from 'node:child_process';
import { gatewayRun } from '../commands/gateway.js';
import { rmSync, readFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, listBudgetSnapshots, logMcpCall, openDatabase, setBudgetThreshold } from '@acc/db';
import { gatewayServerDefs, getRules } from '@acc/mcp';
import { initAcc, syncRepo } from '../commands/engine.js';
import { budgetCommand } from './command.js';
import { applyBudgetChange, budgetReport, measureBudget, previewBudgetChange, type BudgetReport } from './service.js';
import { planAgentBudgets, type PlannedFile } from './plan.js';
import { heuristicEstimator } from '@acc/core';

const previous = process.env.ACC_HOME;
const cwd = process.cwd();
let root = '';
let home = '';

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const BIG = Array.from({ length: 60 }, (_, index) => `Line ${index + 1}: always keep the module boundaries clean and explain every decision.`).join('\n');

function rule(id: string, activation: string, extra = '', body = `Body of ${id}.`): string {
  return `---\nid: ${id}\ntitle: ${id}\ndescription: Description of ${id}\nactivation: ${activation}\ncritical: false\n${extra}tags: []\npriority: 50\n---\n${body}\n`;
}

const temps: string[] = [];
function temp(prefix: string) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}
function repo(name: string): string {
  const dir = path.join(temp('acc-ws-'), name);
  mkdirSync(dir);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

function setup(mode: 'hybrid' | 'files'): void {
  root = temp('acc-root-');
  home = temp('acc-home-');
  process.env.ACC_HOME = home;
  write(
    path.join(root, 'acc.config.yaml'),
    `schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: ${mode} }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: kiro, use: builtin:kiro, enabled: true }\n  - { id: claude-code, use: builtin:claude-code, enabled: true }\n  - { id: agents-md, use: builtin:agents-md, enabled: true }\nworkspaces:\n  - { id: alpha }\n`
  );
  write(
    path.join(root, 'registry/bootstrap/acc-bootstrap.md'),
    `---\nid: acc-bootstrap\ntitle: boot\nactivation: always\ncritical: true\nlocked: true\ntags: []\npriority: 0\n---\nCall get_rules.\n`
  );
  write(path.join(root, 'registry/rules/base/big-rule.md'), rule('big-rule', 'always', '', BIG));
  write(path.join(root, 'registry/rules/base/small-rule.md'), rule('small-rule', 'always'));
  write(path.join(root, 'registry/rules/base/ts-style.md'), rule('ts-style', 'glob', 'globs: ["**/*.ts"]\n'));
  write(
    path.join(root, 'registry/skills/daily-report/SKILL.md'),
    `---\nname: daily-report\ndescription: Write the daily report from the git log\n---\nWrite it.\n`
  );
  write(path.join(root, 'registry/skills/other-skill/SKILL.md'), `---\nname: other-skill\ndescription: Another skill for tests\n---\nDo it.\n`);
  write(path.join(root, 'registry/mcp/servers.yaml'), `servers:\n  agent-control-center:\n    command: acc\n    args: ['mcp', 'serve']\n`);
  write(path.join(root, 'registry/hooks/start.json'), JSON.stringify({ event: 'sessionStart', command: 'acc sync --quiet' }));
  process.chdir(root);
  initAcc(root);
}

beforeEach(() => undefined);

afterEach(() => {
  process.chdir(cwd);
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

const agent = (report: BudgetReport, id: string) => {
  const found = report.agents.find((entry) => entry.agentId === id);
  if (!found) throw new Error(`no agent ${id}`);
  return found;
};

describe('budget breakdown per adapter (hybrid)', () => {
  it('measures what each enabled adapter gets from the sync plan', async () => {
    setup('hybrid');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const report = await budgetReport('alpha', { accRoot: root });
    expect(report.agents.map((entry) => entry.agentId)).toEqual(['cursor', 'kiro', 'claude-code', 'agents-md']);
    for (const id of ['cursor', 'kiro', 'claude-code']) {
      const entry = agent(report, id);
      const ruleIds = entry.items.filter((item) => item.part === 'rules').map((item) => item.id);
      // Hybrid: only always/critical rules are files, and no skills.
      expect(ruleIds).toEqual(expect.arrayContaining(['big-rule', 'small-rule', 'acc-bootstrap']));
      expect(ruleIds).not.toContain('ts-style');
      expect(entry.parts.skills).toBe(0);
      expect(entry.parts.mcp).toBeGreaterThan(300);
      expect(entry.items.find((item) => item.id === 'big-rule')?.movable).toBe(true);
      expect(entry.items.find((item) => item.id === 'acc-bootstrap')?.movable).toBe(false);
    }
    // AGENTS.md is an overview of every rule, with no MCP file of its own.
    const agentsMd = agent(report, 'agents-md');
    expect(agentsMd.parts.mcp).toBe(0);
    expect(agentsMd.parts.rules).toBeGreaterThan(0);
    // The heaviest rule is the big one, and the list is sorted by weight.
    const cursor = agent(report, 'cursor');
    expect(cursor.items.find((item) => item.part === 'rules')?.id).toBe('big-rule');
    expect(cursor.items.map((item) => item.tokens)).toEqual([...cursor.items.map((item) => item.tokens)].sort((a, b) => b - a));
    expect(cursor.total).toBe(Object.values(cursor.parts).reduce((a, b) => a + b, 0));
  }, 120_000);
});

describe('budget breakdown per adapter (files)', () => {
  it('counts skills as name and description only, and non-always rules as their description', async () => {
    setup('files');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const report = await budgetReport('alpha', { accRoot: root });
    for (const id of ['cursor', 'kiro', 'claude-code']) {
      const entry = agent(report, id);
      const skills = entry.items.filter((item) => item.kind === 'skill');
      expect(skills.map((item) => item.id).sort()).toEqual(['daily-report', 'other-skill']);
      // The description is a short line, far below the body of a rule.
      expect(skills.every((item) => item.tokens < 40)).toBe(true);
      expect(skills.every((item) => item.bundle === 'registry' && item.movable)).toBe(true);
      expect(entry.items.find((item) => item.id === 'ts-style')).toMatchObject({ part: 'skills', kind: 'rule' });
      expect(entry.parts.rules).toBeGreaterThan(entry.parts.skills);
    }
  }, 120_000);
});

describe('thresholds', () => {
  it('colours parts and totals and warns when limits are low', async () => {
    setup('hybrid');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const db = openDatabase(path.join(home, 'acc.db'));
    setBudgetThreshold(db, 'rules', 50);
    setBudgetThreshold(db, 'total', 100);
    closeDatabase(db);
    const report = await budgetReport('alpha', { accRoot: root });
    const cursor = agent(report, 'cursor');
    expect(cursor.levels.rules).toBe('over');
    expect(cursor.levels.total).toBe('over');
    expect(cursor.warnings.map((warning) => warning.code)).toEqual(expect.arrayContaining(['rules', 'total']));
    expect(report.thresholds.rules).toBe(50);
  }, 120_000);
});

describe('move to on demand', () => {
  it('removes the file from the plan, lowers the numbers, and the MCP server serves the body', async () => {
    setup('hybrid');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const before = await budgetReport('alpha', { accRoot: root });
    const file = path.join(alpha, '.cursor/rules/acc/big-rule.mdc');
    expect(existsSync(file)).toBe(true);

    const preview = await previewBudgetChange('alpha', { action: 'on-demand', kind: 'rule', id: 'big-rule' }, { accRoot: root });
    const cursorPreview = preview.agents.find((entry) => entry.agentId === 'cursor');
    expect(cursorPreview && cursorPreview.after).toBeLessThan(cursorPreview?.before ?? 0);
    expect(preview.files.map((entry) => entry.path)).toEqual(expect.arrayContaining(['.cursor/rules/acc/big-rule.mdc', '.kiro/steering/acc-big-rule.md']));
    // A preview writes nothing.
    expect(existsSync(file)).toBe(true);

    const applied = await applyBudgetChange('alpha', { action: 'on-demand', kind: 'rule', id: 'big-rule' }, { accRoot: root });
    expect(existsSync(file)).toBe(false);
    expect(applied.report.onDemand).toEqual([{ kind: 'rule', id: 'big-rule' }]);
    const after = agent(applied.report, 'cursor');
    expect(after.items.some((item) => item.id === 'big-rule')).toBe(false);
    expect(after.total).toBe(cursorPreview?.after);
    expect(after.total).toBeLessThan(agent(before, 'cursor').total);

    // The text is only reachable over MCP now.
    const served = getRules(root, {}, { workspaceId: 'alpha' }).rules.find((item) => item.id === 'big-rule') as { body?: string; loading?: string } | undefined;
    expect(served?.loading).toBe('on-demand');
    expect(served?.body).toContain('Line 60');
    const other = getRules(root, {}, { workspaceId: 'beta' }).rules.find((item) => item.id === 'big-rule') as { body?: string } | undefined;
    expect(other?.body).toBeUndefined();

    // Restore writes the file again.
    const restored = await applyBudgetChange('alpha', { action: 'restore', kind: 'rule', id: 'big-rule' }, { accRoot: root });
    expect(existsSync(file)).toBe(true);
    expect(restored.report.onDemand).toEqual([]);
    expect(agent(restored.report, 'cursor').total).toBe(agent(before, 'cursor').total);
  }, 180_000);

  it('refuses a locked rule and an unknown item', async () => {
    setup('hybrid');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    await expect(previewBudgetChange('alpha', { action: 'on-demand', kind: 'rule', id: 'acc-bootstrap' }, { accRoot: root })).rejects.toThrow(
      /cannot be changed/
    );
    await expect(previewBudgetChange('alpha', { action: 'on-demand', kind: 'rule', id: 'nope' }, { accRoot: root })).rejects.toThrow(/not in this workspace/);
    await expect(previewBudgetChange('alpha', { action: 'restore', kind: 'rule', id: 'small-rule' }, { accRoot: root })).rejects.toThrow(
      /not loaded on demand/
    );
  }, 120_000);

  it('disable goes through the workspace switch and drops the item from the plan', async () => {
    setup('files');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const before = agent(await budgetReport('alpha', { accRoot: root }), 'kiro');
    const preview = await previewBudgetChange('alpha', { action: 'disable', kind: 'skill', id: 'daily-report' }, { accRoot: root });
    expect(preview.agents.find((entry) => entry.agentId === 'kiro')?.after).toBeLessThan(before.total);
    const applied = await applyBudgetChange('alpha', { action: 'disable', kind: 'skill', id: 'daily-report' }, { accRoot: root });
    expect(agent(applied.report, 'kiro').items.some((item) => item.id === 'daily-report')).toBe(false);
    expect(existsSync(path.join(alpha, '.acc/skills/daily-report/SKILL.md'))).toBe(false);
  }, 180_000);
});

describe('never used', () => {
  it('flags rules and skills loaded 14+ days with no recorded call, from fake mcp_calls', async () => {
    setup('files');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const db = openDatabase(path.join(home, 'acc.db'));
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
    db.$sqlite.prepare('UPDATE sync_runs SET started_at = ? WHERE workspace_id = ?').run(old, 'alpha');
    logMcpCall(db, { tool: 'get_skill', artifactIds: ['daily-report'], workspaceId: 'alpha', ts: Date.now() - 2 * 86_400_000 });
    closeDatabase(db);
    const report = await budgetReport('alpha', { accRoot: root, fresh: true });
    const kiro = agent(report, 'kiro');
    expect(report.hasCalls).toBe(true);
    expect(kiro.items.find((item) => item.id === 'daily-report')).toMatchObject({ neverUsed: false, uses: 1 });
    expect(kiro.items.find((item) => item.id === 'other-skill')).toMatchObject({ neverUsed: true, uses: 0, lastUsedAt: null });
    expect(kiro.items.find((item) => item.kind === 'mcp-tools')?.neverUsed).toBe(false);
  }, 120_000);

  it('flags nothing in a young workspace', async () => {
    setup('files');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const report = await budgetReport('alpha', { accRoot: root });
    expect(report.agents.flatMap((entry) => entry.items).some((item) => item.neverUsed)).toBe(false);
  }, 120_000);
});

describe('cache and snapshots', () => {
  it('serves the cached report until something changes, and records one snapshot per day', async () => {
    setup('hybrid');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const first = await budgetReport('alpha', { accRoot: root });
    const second = await budgetReport('alpha', { accRoot: root });
    expect(second.computedAt).toBe(first.computedAt);
    const db = openDatabase(path.join(home, 'acc.db'));
    setBudgetThreshold(db, 'rules', 123);
    const third = await budgetReport('alpha', { accRoot: root });
    expect(third.computedAt).not.toBe(first.computedAt);
    expect(third.thresholds.rules).toBe(123);
    const rows = listBudgetSnapshots(db, 'alpha', { agentId: 'cursor' });
    closeDatabase(db);
    expect(new Set(rows.map((row) => row.day)).size).toBe(1);
    expect(rows.filter((row) => row.part === 'rules')).toHaveLength(1);
  }, 120_000);

  it('recomputes after a sync that changes the plan', async () => {
    setup('hybrid');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const first = await budgetReport('alpha', { accRoot: root });
    write(path.join(root, 'registry/rules/base/new-rule.md'), rule('new-rule', 'always', '', BIG));
    await syncRepo(alpha, { accRoot: root });
    const next = await budgetReport('alpha', { accRoot: root });
    expect(agent(next, 'cursor').total).toBeGreaterThan(agent(first, 'cursor').total);
    const measured = await measureBudget('alpha', { accRoot: root });
    expect(measured.report.agents.length).toBe(4);
  }, 120_000);
});

describe('planAgentBudgets (pure)', () => {
  const hooks: PlannedFile = {
    path: '.cursor/hooks.json',
    status: 'managed',
    hash: 'h',
    targetId: 'cursor',
    detail: { scope: 'workspace', format: 'hooks-merge', content: '{}' },
  };
  const facts = {
    contentMode: 'hybrid',
    delivery: 'local' as const,
    targets: ['cursor', 'agents-md'],
    servers: ['agent-control-center', 'codegraph'],
    ruleIds: [],
    lockedRuleIds: [],
    skillBundles: {},
    externalSkills: [],
    onDemand: [],
  };
  const mcp: PlannedFile = {
    path: '.cursor/mcp.json',
    status: 'managed',
    hash: 'h',
    targetId: 'cursor',
    detail: { scope: 'workspace', format: 'json-merge', content: '{}' },
  };

  it('adds the session-start block only for targets with a hook file, and marks unknown servers as estimates', () => {
    const summaries = planAgentBudgets({
      files: [hooks, mcp],
      facts,
      accTools: { tokens: 700, count: 10 },
      inject: { profile: 'Profile line', memory: '[ACC memory · repo · 1 mục]\n- (fix) a thing [mem:abc]', handoff: 'Goal: ship it' },
    });
    const cursor = summaries.find((entry) => entry.agentId === 'cursor');
    const agentsMd = summaries.find((entry) => entry.agentId === 'agents-md');
    expect(cursor?.parts.memory).toBeGreaterThan(0);
    expect(cursor?.parts.handoff).toBeGreaterThan(0);
    expect(cursor?.parts.mcp).toBe(700 + 800);
    expect(cursor?.items.find((item) => item.id === 'codegraph')?.estimated).toBe(true);
    expect(agentsMd?.total).toBe(0);
  });

  it('charges a server the size of its catalog entry and keeps the flat estimate for one that was never listed', () => {
    const summaries = planAgentBudgets({
      files: [mcp],
      facts: { ...facts, servers: ['agent-control-center', 'codegraph', 'github'] },
      accTools: { tokens: 700, count: 10 },
      serverTokens: { codegraph: 3200 },
    });
    const cursor = summaries.find((entry) => entry.agentId === 'cursor');
    expect(cursor?.parts.mcp).toBe(700 + 3200 + 800);
    expect(cursor?.items.find((item) => item.id === 'codegraph')).toMatchObject({ tokens: 3200 });
    expect(cursor?.items.find((item) => item.id === 'codegraph')?.estimated).toBeUndefined();
    expect(cursor?.items.find((item) => item.id === 'github')).toMatchObject({ tokens: 800, estimated: true });
  });

  it('skips the block when injection is off, and uses the estimator it is given', () => {
    const fixed = planAgentBudgets({ files: [hooks], facts, accTools: { tokens: 0, count: 0 }, inject: null, estimator: { id: 'x', estimate: () => 7 } });
    expect(fixed.find((entry) => entry.agentId === 'cursor')?.parts.memory).toBe(0);
    expect(heuristicEstimator.id).not.toBe('x');
  });
});

describe('acc budget', () => {
  it('prints the budget, edits the limits, and applies a change only with --yes', async () => {
    setup('hybrid');
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    process.chdir(alpha);
    const text = await budgetCommand(['alpha'], { yes: false });
    expect(text).toContain('Context budget of alpha');
    expect(text).toMatch(/cursor {2}total [\d,]+/);
    expect(text).toContain('big-rule');
    const json = JSON.parse(await budgetCommand(['alpha', '--json'], { yes: false })) as BudgetReport;
    expect(json.agents.map((entry) => entry.agentId)).toContain('kiro');

    expect(await budgetCommand(['thresholds', '--set', 'rules=777'], { yes: false })).toContain('rules 777 (default 5000)');
    expect(await budgetCommand(['thresholds', '--reset'], { yes: false })).toContain('rules 5000');
    await expect(budgetCommand(['thresholds', '--set', 'nope=1'], { yes: false })).rejects.toThrow(/Unknown limit/);

    // No terminal and no --yes: shows the preview and changes nothing.
    const dry = await budgetCommand(['on-demand', 'rule', 'big-rule', '--workspace', 'alpha'], { yes: false });
    expect(dry).toContain('Not applied');
    expect(existsSync(path.join(alpha, '.cursor/rules/acc/big-rule.mdc'))).toBe(true);
    const done = await budgetCommand(['on-demand', 'rule', 'big-rule', '--workspace', 'alpha'], { yes: true });
    expect(done).toContain('now loads on demand');
    expect(existsSync(path.join(alpha, '.cursor/rules/acc/big-rule.mdc'))).toBe(false);
    expect(await budgetCommand(['alpha'], { yes: false })).toContain('On demand here: rule big-rule');
  }, 180_000);
});

it('previews, routes and restores workspace files with a native pin and an unrelated server', async () => {
  setup('files');
  const alpha = repo('alpha');
  write(path.join(home, 'library/mcp/servers.yaml'), 'servers:\n  demo:\n    command: node\n    args: ["-e", "process.exit(0)"]\n');
  await syncRepo(alpha, { accRoot: root });
  const mcp = path.join(alpha, '.cursor/mcp.json');
  const doc = JSON.parse(readFileSync(mcp, 'utf8'));
  expect(doc.mcpServers.demo).toBeDefined();
  doc.mcpServers.personal = { command: 'mine' };
  write(mcp, JSON.stringify(doc, null, 2));
  const run = (...args: string[]) => gatewayRun([...args, '--workspace', 'alpha', '--yes']);
  const preview = JSON.parse(await run('on', '--dry-run'));
  expect(preview.files.some((f: { status: string }) => f.status === 'remove')).toBe(true);
  expect(readFileSync(mcp, 'utf8')).toContain('demo');
  const applied = JSON.parse(await run('on'));
  expect(applied.files).toEqual(preview.files);
  expect((await gatewayServerDefs(root, 'alpha')).map((s) => s.id)).toContain('demo');
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    for (const [id, tokens] of [
      ['a', 5000],
      ['b', 7000],
    ] as const) {
      const call = logMcpCall(db, { workspaceId: 'alpha', tool: 'find_skill', resultTokens: tokens });
      db.$sqlite.prepare('UPDATE mcp_calls SET session_id=? WHERE id=?').run(id, call);
    }
  } finally {
    closeDatabase(db);
  }
  expect(applied.savings.items).toContainEqual({ kind: 'mcp', id: 'demo', nativeTokens: 800 });
  expect(readFileSync(mcp, 'utf8')).not.toContain('demo');
  expect(readFileSync(mcp, 'utf8')).toContain('personal');
  const { report, plan } = await measureBudget('alpha', { accRoot: root });
  expect(heuristicEstimator.estimate(plan.selectedRules?.find((r) => r.id === 'acc-bootstrap')?.body ?? '')).toBeLessThan(120);
  expect(agent(report, 'cursor').items.some((i) => i.kind === 'stub')).toBe(true);
  expect(report.gateway?.runtime).toEqual({ sessions: 2, medianFetchTokens: 6000 });
  expect(agent(report, 'cursor').warnings.some((w) => w.code === 'gateway')).toBe(true);
  await run('pin', 'mcp', 'demo');
  expect((await gatewayServerDefs(root, 'alpha')).map((s) => s.id)).not.toContain('demo');
  await run('unpin', 'mcp', 'demo');
  expect(report.onDemand).toContainEqual({ kind: 'skill', id: 'daily-report' });
  await run('pin', 'skill', 'daily-report');
  expect((await measureBudget('alpha', { accRoot: root })).report.onDemand).not.toContainEqual({ kind: 'skill', id: 'daily-report' });
  await run('unpin', 'skill', 'daily-report');
  await run('stubs', 'off');
  expect((await measureBudget('alpha', { accRoot: root })).plan.facts?.gatewayLine).toBe('');
  await run('off');
  expect(JSON.parse(readFileSync(mcp, 'utf8'))).toEqual(doc);
}, 120000);
