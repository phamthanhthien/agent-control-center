import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { AuditServices, AuditView } from './audit.js';
import { createContainer } from './container.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const url = (path: string): string => `http://localhost/api/v1/library/rules/${path}`;

const STATEMENT = 'line-endings#0123456789';

const view = (workspace: string | null): AuditView => ({
  workspace,
  workspaces: ['alpha', 'beta'],
  findings: [
    {
      statementId: STATEMENT,
      ruleId: 'line-endings',
      workspaceId: workspace,
      text: 'Always write LF line endings.',
      verdict: 'enforced',
      suggestions: [],
      basis: ['gitattributes'],
      corrections: 2,
      source: 'catalog',
      confidence: 0.9,
      status: 'open',
    },
  ],
  summary: { total: 1, byVerdict: { enforced: 1, enforceable: 0, partly: 0, prose: 0, conflict: 0 }, enforcedTokens: 7 },
  checkedAt: '2026-12-19T09:00:00.000Z',
  stored: true,
  projectRules: [],
  onDemand: [],
});

function services(calls: string[]): AuditServices {
  return {
    read: async (query) => (calls.push(`read:${JSON.stringify(query)}`), view(query.workspace)),
    run: async (query) => (
      calls.push(`run:${JSON.stringify(query)}`),
      query.rule === 'missing' ? { ok: false, message: 'Rule missing is not one of the rules.' } : { ok: true, view: view(query.workspace) }
    ),
    dismiss: async (id, workspace) => (calls.push(`dismiss:${id}:${workspace}`), { ok: true }),
    corrections: async (query) => {
      calls.push(`corrections:${JSON.stringify(query)}`);
      if (query.since === '99999d') throw new Error('bad since');
      return { corrections: [], byRule: [{ ruleId: 'line-endings', count: 3, lastAt: '2026-12-18T00:00:00.000Z' }] };
    },
    onDemand: async (rule, workspace) => (calls.push(`on-demand:${rule}:${workspace}`), { ok: true, message: `rule ${rule} now loads on demand.` }),
    shorten: async (input) => (
      calls.push(`shorten:${JSON.stringify(input)}`),
      {
        ok: true,
        shorten: {
          ruleId: input.rule,
          statementId: input.statementId,
          path: '~/.acc/project/alpha/a.md',
          startLine: 3,
          removed: ['- One.'],
          applied: input.apply,
        },
      }
    ),
  };
}

describe('rules audit routes', () => {
  it('answer 503 until the services are injected, and need the token', async () => {
    const app = createApp(container, 'secret');
    expect((await app.request(url('audit'), { headers: auth })).status).toBe(503);
    expect((await app.request(url('audit/run'), post({}))).status).toBe(503);
    expect((await app.request(url('audit/dismiss'), post({ statementId: STATEMENT }))).status).toBe(503);
    expect((await app.request(url('audit/on-demand'), post({ rule: 'a', workspace: 'alpha' }))).status).toBe(503);
    expect((await app.request(url('audit/shorten'), post({}))).status).toBe(503);
    expect((await app.request(url('corrections'), { headers: auth })).status).toBe(503);
    expect((await app.request(url('audit'), { headers: { host: 'localhost' } })).status).toBe(401);
  });

  it('reads the stored findings of a workspace, or the global audit when none is named', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { audit: services(calls) });
    const one = await app.request(url('audit?workspace=alpha&rule=line-endings'), { headers: auth });
    expect(one.status).toBe(200);
    expect(await one.json()).toMatchObject({ workspace: 'alpha', findings: [{ statementId: STATEMENT, status: 'open' }] });
    expect(((await (await app.request(url('audit'), { headers: auth })).json()) as AuditView).workspace).toBeNull();
    expect(((await (await app.request(url('audit?workspace='), { headers: auth })).json()) as AuditView).workspace).toBeNull();
    expect(calls).toEqual(['read:{"workspace":"alpha","rule":"line-endings"}', 'read:{"workspace":null}', 'read:{"workspace":null}']);
  });

  it('does not take audit or corrections for the id of a rule', async () => {
    const app = createApp(container, 'secret', { audit: services([]), dashboard: undefined });
    // With no dashboard service the rule route answers 503, the audit route its own payload.
    expect((await app.request(url('audit'), { headers: auth })).status).toBe(200);
    expect((await app.request(url('corrections'), { headers: auth })).status).toBe(200);
    expect((await app.request(url('some-rule'), { headers: auth })).status).toBe(503);
  });

  it('refuses a workspace or rule that is not an id', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { audit: services(calls) });
    expect((await app.request(url('audit?workspace=..%2Fx'), { headers: auth })).status).toBe(400);
    expect((await app.request(url('audit?rule=a%20b'), { headers: auth })).status).toBe(400);
    expect((await app.request(url('audit/run'), post({ workspace: 'a b' }))).status).toBe(400);
    expect((await app.request(url('audit/run'), post({ workspace: 3 }))).status).toBe(400);
    expect((await app.request(url('audit/run'), post([]))).status).toBe(400);
    expect((await app.request(url('audit/run'), { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{' })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('runs the audit and answers the view, or why it could not run', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { audit: services(calls) });
    expect((await app.request(url('audit/run'), post({ workspace: 'alpha', resolve: 'true' }))).status).toBe(400);
    expect((await app.request(url('audit/run'), post({ resolve: true }))).status).toBe(400);
    const ok = await app.request(url('audit/run'), post({ workspace: 'alpha' }));
    expect(await ok.json()).toMatchObject({ status: 'ok', view: { workspace: 'alpha' } });
    expect((await app.request(url('audit/run'), post({ workspace: 'alpha', resolve: true }))).status).toBe(200);
    const global = await app.request(url('audit/run'), post({}));
    expect(await global.json()).toMatchObject({ status: 'ok', view: { workspace: null } });
    const failed = await app.request(url('audit/run'), post({ workspace: 'alpha', rule: 'missing' }));
    expect(await failed.json()).toEqual({ status: 'failed', message: 'Rule missing is not one of the rules.' });
    expect(calls).toEqual([
      'run:{"workspace":"alpha"}',
      'run:{"workspace":"alpha","resolve":true}',
      'run:{"workspace":null}',
      'run:{"workspace":"alpha","rule":"missing"}',
    ]);
  });

  it('dismisses a finding by statement id', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { audit: services(calls) });
    expect(await (await app.request(url('audit/dismiss'), post({ statementId: STATEMENT, workspace: 'alpha' }))).json()).toEqual({ status: 'ok' });
    expect(await (await app.request(url('audit/dismiss'), post({ statementId: STATEMENT }))).json()).toEqual({ status: 'ok' });
    for (const body of [{}, { statementId: 'nope' }, { statementId: `${STATEMENT}0` }, { statementId: STATEMENT, workspace: 'a b' }, { statementId: 4 }]) {
      expect((await app.request(url('audit/dismiss'), post(body))).status, JSON.stringify(body)).toBe(400);
    }
    expect(calls).toEqual([`dismiss:${STATEMENT}:alpha`, `dismiss:${STATEMENT}:null`]);
  });

  it('lists corrections with the filters it is given', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { audit: services(calls) });
    const res = await app.request(url('corrections?workspace=alpha&rule=line-endings&since=30d'), { headers: auth });
    expect(await res.json()).toEqual({ corrections: [], byRule: [{ ruleId: 'line-endings', count: 3, lastAt: '2026-12-18T00:00:00.000Z' }] });
    await app.request(url('corrections'), { headers: auth });
    expect(calls).toEqual(['corrections:{"workspace":"alpha","rule":"line-endings","since":"30d"}', 'corrections:{}']);
    expect((await app.request(url('corrections?since=yesterday'), { headers: auth })).status).toBe(400);
    expect((await app.request(url('corrections?since=99999d'), { headers: auth })).status).toBe(400);
    expect((await app.request(url('corrections?workspace=a%20b'), { headers: auth })).status).toBe(400);
    expect((await app.request(url('corrections?since=2026-12-01'), { headers: auth })).status).toBe(200);
  });

  it('loads a rule on demand for a workspace', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { audit: services(calls) });
    expect(await (await app.request(url('audit/on-demand'), post({ rule: 'line-endings', workspace: 'alpha' }))).json()).toEqual({
      status: 'ok',
      message: 'rule line-endings now loads on demand.',
    });
    for (const body of [{ rule: 'line-endings' }, { workspace: 'alpha' }, { rule: 'a b', workspace: 'alpha' }, { rule: 'a', workspace: '' }]) {
      expect((await app.request(url('audit/on-demand'), post(body))).status, JSON.stringify(body)).toBe(400);
    }
    expect(calls).toEqual(['on-demand:line-endings:alpha']);
  });

  it('previews and applies a shorten of a project rule', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { audit: services(calls) });
    const body = { rule: 'line-endings', statementId: STATEMENT, workspace: 'alpha' };
    expect(await (await app.request(url('audit/shorten'), post({ ...body, apply: false }))).json()).toMatchObject({
      status: 'ok',
      shorten: { ruleId: 'line-endings', applied: false, removed: ['- One.'] },
    });
    expect(await (await app.request(url('audit/shorten'), post({ ...body, apply: true }))).json()).toMatchObject({ shorten: { applied: true } });
    for (const bad of [
      body,
      { ...body, apply: 'yes' },
      { ...body, statementId: 'x', apply: true },
      { ...body, workspace: undefined, apply: true },
      { ...body, rule: '', apply: true },
    ]) {
      expect((await app.request(url('audit/shorten'), post(bad))).status, JSON.stringify(bad)).toBe(400);
    }
    expect(calls).toEqual([`shorten:${JSON.stringify({ ...body, apply: false })}`, `shorten:${JSON.stringify({ ...body, apply: true })}`]);
  });
});
