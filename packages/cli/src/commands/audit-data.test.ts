import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addCorrection, closeDatabase, openDatabase } from '@acc/db';
import { statementId } from '@acc/core';
import { createAuditServices, findProjectRule, readAuditView } from './audit-data.js';

/*
 * The services behind the Audit tab of Library > Rules, against a temporary ACC root, ACC home and repo. HOME and USERPROFILE
 * point into the same temporary folder, so nothing here touches the real configuration of whoever runs the tests.
 */

const STYLE =
  '---\nid: style\ntitle: Style\nactivation: always\ncritical: false\ntags: []\npriority: 20\n---\n# Code\n\n- No console.log.\n- Never use any.\n- Be kind in reviews.\n';
const TEAM =
  '---\nid: team-style\ntitle: Team style\nactivation: always\ncritical: false\ntags: []\npriority: 40\n---\n- Use pnpm.\n- No console.log in app code.\n- Be kind in reviews, always.\n';
const CONFIG =
  'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\nworkspaces:\n  - { id: alpha }\n';

interface Env {
  temp: string;
  root: string;
  home: string;
  repo: string;
}

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME, user: process.env.USERPROFILE, cwd: process.cwd() };
let env: Env;

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function register(id: string, repo: string): void {
  const db = openDatabase(path.join(env.home, 'acc.db'));
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run(id, repo);
  closeDatabase(db);
}

const projectFile = (): string => path.join(env.home, 'project', 'alpha', 'team.md');
const services = () => createAuditServices(env.home, () => env.root);
const idOf = (ruleId: string, text: string): string => statementId(ruleId, text);

beforeEach(() => {
  const temp = mkdtempSync(path.join(tmpdir(), 'acc-audit-data-'));
  env = { temp, root: path.join(temp, 'root'), home: path.join(temp, 'acc-home'), repo: path.join(temp, 'work', 'alpha') };
  mkdirSync(env.home, { recursive: true });
  process.env.ACC_HOME = env.home;
  process.env.HOME = temp;
  process.env.USERPROFILE = temp;
  write(path.join(env.root, 'acc.config.yaml'), CONFIG);
  write(path.join(env.root, 'registry/rules/base/style.md'), STYLE);
  write(projectFile(), TEAM);
  mkdirSync(env.repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: env.repo });
  write(path.join(env.repo, '.eslintrc.json'), JSON.stringify({ root: true, rules: { 'no-console': 'error' } }));
  write(path.join(env.repo, 'package.json'), JSON.stringify({ name: 'alpha', packageManager: 'pnpm@10.0.0', scripts: { test: 'vitest run' } }));
  register('alpha', env.repo);
});

afterEach(() => {
  process.chdir(saved.cwd);
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
    ['USERPROFILE', saved.user],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(env.temp, { recursive: true, force: true });
});

describe('reading the stored findings', () => {
  it('has no findings before an audit ran, and still lists the workspaces and the project rules', async () => {
    const view = await services().read({ workspace: 'alpha' });
    expect(view).toMatchObject({
      workspace: 'alpha',
      workspaces: ['alpha'],
      findings: [],
      checkedAt: null,
      stored: true,
      projectRules: ['team-style'],
      onDemand: [],
      summary: { total: 0 },
    });
  });

  it('says nothing can be stored when acc.db does not exist', () => {
    rmSync(path.join(env.home, 'acc.db'), { force: true });
    expect(readAuditView({ workspace: null }, env.home, env.root)).toMatchObject({ stored: false, workspaces: [], findings: [], checkedAt: null });
    expect(existsSync(path.join(env.home, 'acc.db'))).toBe(false);
  });

  it('answers the findings an audit stored, ranked, with the summary and the time of the run', async () => {
    const run = await services().run({ workspace: 'alpha' });
    expect(run.ok).toBe(true);
    const view = await services().read({ workspace: 'alpha' });
    expect(view.findings.map((item) => item.text)).toEqual(expect.arrayContaining(['No console.log.', 'Never use any.', 'Use pnpm.']));
    expect(view.findings).toHaveLength(6);
    expect(view.summary.total).toBe(6);
    expect(view.summary.byVerdict.enforced).toBe(view.findings.filter((item) => item.verdict === 'enforced').length);
    expect(view.findings.every((item) => item.status === 'open' && item.workspaceId === 'alpha')).toBe(true);
    expect(view.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // Enforced statements rank after the enforceable ones, prose last.
    const order = view.findings.map((item) => item.verdict);
    expect(order.indexOf('enforceable')).toBeLessThan(order.indexOf('enforced'));
    expect(order[order.length - 1]).toBe('prose');
  });

  it('narrows the findings to one rule and keeps the other workspaces apart', async () => {
    await services().run({ workspace: 'alpha' });
    await services().run({ workspace: null });
    const one = await services().read({ workspace: 'alpha', rule: 'team-style' });
    expect(new Set(one.findings.map((item) => item.ruleId))).toEqual(new Set(['team-style']));
    const global = await services().read({ workspace: null });
    expect(global.workspace).toBeNull();
    expect(global.findings.every((item) => item.workspaceId === null)).toBe(true);
    expect(global.findings.some((item) => item.ruleId === 'team-style')).toBe(false);
  });

  it('counts the corrections of the last 30 days on the statement they fall under', async () => {
    const db = openDatabase(path.join(env.home, 'acc.db'));
    addCorrection(db, { workspaceId: 'alpha', ruleId: 'style', wrong: 'left a console.log', right: 'No console.log', method: 'tool' });
    closeDatabase(db);
    await services().run({ workspace: 'alpha' });
    const view = await services().read({ workspace: 'alpha' });
    expect(view.findings[0]).toMatchObject({ text: 'No console.log.', corrections: 1 });
  });
});

describe('running the audit', () => {
  it('says why it could not run instead of throwing', async () => {
    expect(await services().run({ workspace: 'ghost' })).toMatchObject({ ok: false, message: expect.stringContaining('Unknown workspace ghost') });
    expect(await services().run({ workspace: 'alpha', rule: 'nope' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('Rule nope is not one of'),
    });
  });

  it('audits the registry and library rules for the global view', async () => {
    const run = await services().run({ workspace: null });
    expect(run).toMatchObject({ ok: true, view: { workspace: null, stored: true } });
    if (!run.ok) throw new Error('unreachable');
    expect(new Set(run.view.findings.map((item) => item.ruleId))).toEqual(new Set(['style']));
  });
});

describe('dismissing a finding', () => {
  it('marks it dismissed and keeps it in the view', async () => {
    await services().run({ workspace: 'alpha' });
    const target = idOf('style', 'Never use any.');
    expect(await services().dismiss(target, 'alpha')).toEqual({ ok: true });
    const view = await services().read({ workspace: 'alpha' });
    expect(view.findings.find((item) => item.statementId === target)?.status).toBe('dismissed');
    expect(view.findings.filter((item) => item.status === 'dismissed')).toHaveLength(1);
  });

  it('says so for a statement with no finding and when there is no database', async () => {
    await services().run({ workspace: 'alpha' });
    expect(await services().dismiss('style#0000000000', 'alpha')).toMatchObject({ ok: false, message: expect.stringContaining('No audit finding') });
    rmSync(path.join(env.home, 'acc.db'), { force: true });
    expect(await services().dismiss(idOf('style', 'Never use any.'), 'alpha')).toMatchObject({
      ok: false,
      message: expect.stringContaining('No ACC database'),
    });
  });
});

describe('corrections', () => {
  it('lists them newest first with the count per rule, for one workspace and rule', async () => {
    const db = openDatabase(path.join(env.home, 'acc.db'));
    addCorrection(db, { workspaceId: 'alpha', ruleId: 'style', wrong: 'left a console.log', right: 'No console.log', method: 'tool', now: Date.now() - 2000 });
    addCorrection(db, { workspaceId: 'alpha', ruleId: 'style', wrong: 'used any', right: 'Never use any', method: 'prompt', now: Date.now() - 1000 });
    addCorrection(db, { workspaceId: 'beta', ruleId: 'team-style', wrong: 'x', right: 'Use pnpm', method: 'tool' });
    closeDatabase(db);
    const all = await services().corrections({});
    expect(all.corrections).toHaveLength(3);
    const alpha = await services().corrections({ workspace: 'alpha', rule: 'style', since: '30d' });
    expect(alpha.corrections.map((item) => item.right)).toEqual(['Never use any', 'No console.log']);
    expect(alpha.byRule).toMatchObject([{ ruleId: 'style', count: 2 }]);
    expect(alpha.corrections[0]).toMatchObject({ method: 'prompt', workspaceId: 'alpha', sessionId: null, paths: [] });
  });

  it('is empty without a database and refuses a since that is not a time', async () => {
    await expect(services().corrections({ since: 'soon' })).rejects.toThrow();
    rmSync(path.join(env.home, 'acc.db'), { force: true });
    expect(await services().corrections({})).toEqual({ corrections: [], byRule: [] });
  });
});

describe('shortening a project rule', () => {
  const input = (text: string, apply: boolean, over: { rule?: string; workspace?: string } = {}) => ({
    rule: over.rule ?? 'team-style',
    workspace: over.workspace ?? 'alpha',
    statementId: idOf(over.rule ?? 'team-style', text),
    apply,
  });

  it('previews the cut without writing', async () => {
    const before = readFileSync(projectFile(), 'utf8');
    const done = await services().shorten(input('No console.log in app code.', false));
    expect(done).toMatchObject({
      ok: true,
      shorten: { ruleId: 'team-style', applied: false, removed: ['- No console.log in app code.'], startLine: 10, path: '~/acc-home/project/alpha/team.md' },
    });
    expect(readFileSync(projectFile(), 'utf8')).toBe(before);
  });

  it('writes the cut, records enforcement and the other statements, and drops the finding of the statement', async () => {
    await services().run({ workspace: 'alpha' });
    const target = idOf('team-style', 'No console.log in app code.');
    expect((await services().read({ workspace: 'alpha' })).findings.some((item) => item.statementId === target)).toBe(true);
    const done = await services().shorten(input('No console.log in app code.', true));
    expect(done).toMatchObject({ ok: true, shorten: { applied: true } });
    const written = readFileSync(projectFile(), 'utf8');
    expect(written).toContain('ref: no-console');
    expect(written).not.toContain('No console.log in app code.');
    expect(written).toContain('Use pnpm.');
    expect((await services().read({ workspace: 'alpha' })).findings.some((item) => item.statementId === target)).toBe(false);
  });

  it('refuses a rule that is not a project rule of that workspace', async () => {
    expect(await services().shorten(input('Never use any.', true, { rule: 'style' }))).toMatchObject({
      ok: false,
      message: expect.stringContaining('not a project rule of alpha'),
    });
    expect(await services().shorten(input('Use pnpm.', true, { workspace: 'beta' }))).toMatchObject({
      ok: false,
      message: expect.stringContaining('project rule of another workspace'),
    });
    expect(readFileSync(projectFile(), 'utf8')).toBe(TEAM);
  });

  it('refuses a statement the rule does not have', async () => {
    const done = await services().shorten({ rule: 'team-style', workspace: 'alpha', statementId: 'team-style#0000000000', apply: true });
    expect(done).toMatchObject({ ok: false, message: expect.stringContaining('cannot be cut out automatically') });
    expect(readFileSync(projectFile(), 'utf8')).toBe(TEAM);
  });

  it('does not write a rule from the old registry/project folder', () => {
    write(path.join(env.root, 'registry/project/beta/old.md'), TEAM.replace('team-style', 'old-style'));
    expect(findProjectRule(env.root, 'old-style', 'beta')).toContain('acc rules migrate');
    const found = findProjectRule(env.root, 'team-style', 'alpha');
    expect(found).toMatchObject({ display: '~/acc-home/project/alpha/team.md' });
  });
});
