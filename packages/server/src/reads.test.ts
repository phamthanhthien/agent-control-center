import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addMemory, closeDatabase, openDatabase, saveBudgetSnapshot, saveNarrative, setBudgetThreshold, setHandoffSetting } from '@acc/db';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import { createReadServices, parseDoctorLines } from './reads.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-reads-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const container = () => createContainer({ home: dir, schemaVersion: 's', appVersion: 'a' });
const auth = { authorization: 'Bearer t', host: 'localhost' };
const get = (app: ReturnType<typeof createApp>, route: string, headers: Record<string, string> = { host: 'localhost' }) =>
  app.request(`http://localhost/api/v1/${route}`, { headers });

describe('read routes', () => {
  it('answer 503 without read services and 401 without the token', async () => {
    const app = createApp(container(), 't');
    for (const route of [
      'summary',
      'shell',
      'health/report',
      'search',
      'sessions',
      'sessions/stamp',
      'sessions/s1',
      'sessions/s1/events',
      'sessions/s1/graph',
      'workspaces',
      'workspaces/a',
      'library/switches',
      'library/prompts',
      'library/agents',
      'library/tools',
      'memory/list',
      'memory/settings',
      'memory/export',
      'memory/items/m1',
      'memory/repos/a',
      'memory/sessions/s1/recalls',
      'insights?from=2026-01-01&to=2026-01-31',
      'budget/thresholds',
      'budget/trend/a',
      'integrations/targets',
      'integrations/mcp',
      'speckit',
      'speckit/extensions',
      'handoffs/switches',
      'handoffs/repos/a',
      'handoffs/repos/a/sessions/s1',
      'threads',
      'docs',
    ]) {
      expect((await get(app, route)).status).toBe(401);
      expect((await get(app, route, auth)).status).toBe(503);
    }
  });

  it('serve empty answers for an empty home', async () => {
    const reads = createReadServices({ home: dir, root: dir, doctor: () => ['ok fine', 'warn careful', 'plain'], acp: () => false });
    const app = createApp(container(), 't', { reads });
    expect(await (await get(app, 'summary', auth)).json()).toEqual({ repos: [], runs: [], events: [] });
    const shell = (await (await get(app, 'shell', auth)).json()) as { driftCount: number; acp: boolean; usage: unknown };
    expect(shell).toMatchObject({ driftCount: 0, acp: false, usage: { agents: [], turns: 0, tokens: null } });
    const health = (await (await get(app, 'health/report', auth)).json()) as { counts: unknown };
    expect(health.counts).toEqual({ ok: 1, warn: 2, fail: 0 });
    const search = (await (await get(app, 'search', auth)).json()) as { group: string }[];
    expect(search.filter((entry) => entry.group === 'k_page')).toHaveLength(11);
  });

  it('turns a failing doctor into one failed check', async () => {
    const reads = createReadServices({
      home: dir,
      root: dir,
      doctor: () => {
        throw new Error('boom');
      },
      acp: () => true,
    });
    expect((await reads.health()).checks).toEqual([{ level: 'fail', text: 'boom' }]);
  });

  it('keeps unknown doctor lines as warnings', () => {
    expect(parseDoctorLines(['ok a', '', 'odd'])).toEqual([
      { level: 'ok', text: 'a' },
      { level: 'warn', text: 'odd' },
    ]);
  });
});

describe('sessions routes', () => {
  const NOW = new Date(2026, 10, 30, 12, 0, 0);
  const services = () => createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false, now: () => NOW });
  function seed(count: number) {
    const db = openDatabase(path.join(dir, 'acc.db'));
    const insert = db.$sqlite.prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, turns, tool_calls)
       VALUES (?, 'kiro', ?, 0, 'cli', 'app', 'm1', 'me', ?, ?, 'ended', 1, 2)`
    );
    for (let i = 0; i < count; i++) {
      const at = new Date(NOW.getTime() - i * 60_000).toISOString();
      insert.run(`s${i}`, `s${i}`, at, at);
    }
    closeDatabase(db);
  }

  it('answer 503 while no database exists', async () => {
    const app = createApp(container(), 't', { reads: services() });
    for (const route of ['sessions', 'sessions/stamp', 'sessions/s1/events']) expect((await get(app, route, auth)).status).toBe(503);
    expect((await get(app, 'sessions/s1', auth)).status).toBe(404);
  });

  it('filters before pagination and highlights the events in open alert evidence', async () => {
    seed(30);
    const db = openDatabase(path.join(dir, 'acc.db'));
    try {
      db.$sqlite
        .exec(`INSERT INTO agent_events (id,session_id,seq,ts,type,native,tool) VALUES ('e1','s3',1,'2026-11-30T05:00:00Z','tool.failed','n','Read'),('e2','s3',2,'2026-11-30T05:00:01Z','tool.call','n','Read');
 INSERT INTO session_alerts(id,session_id,kind,reason,severity,evidence_json,opened_at,last_seen_at) VALUES('alert','s3','looping','loop.same-failure','warn','{"eventIds":["e1"]}','1','1')`);
      const reads = services();
      expect(await reads.sessionsPage({ status: 'attention' })).toMatchObject({ total: 1, rows: [{ id: 's3', alerts: [{ kind: 'looping' }] }] });
      const detail = await reads.sessionDetail('s3');
      expect(detail?.alerts?.[0]?.evidence).toEqual({ eventIds: ['e1'] });
      expect(detail?.turns[0]?.events.map((e) => Boolean(e.highlighted))).toEqual([true, false]);
      expect((await reads.sessionSummary('s3'))?.stamp).toBe(detail?.stamp);
      db.$sqlite.exec("UPDATE session_alerts SET closed_at='2'");
      expect((await reads.sessionSummary('s3'))?.stamp).not.toBe(detail?.stamp);
      expect((await reads.sessionsPage({ status: 'attention' }))?.total).toBe(0);
    } finally {
      closeDatabase(db);
    }
  });
  it('serve the first page of 25, the next page and a session summary', async () => {
    seed(60);
    const app = createApp(container(), 't', { reads: services() });
    const first = (await (await get(app, 'sessions', auth)).json()) as { total: number; rows: { id: string }[]; page: number; pageSize: number };
    expect(first).toMatchObject({ total: 60, page: 1, pageSize: 25 });
    expect(first.rows).toHaveLength(25);
    const second = (await (await get(app, 'sessions?page=3&repo=app', auth)).json()) as { rows: unknown[]; page: number };
    expect(second.page).toBe(3);
    expect(second.rows).toHaveLength(10);
    const summary = (await (await get(app, 'sessions/s3', auth)).json()) as { row: { id: string; turns: number }; stamp: string };
    expect(summary.row).toMatchObject({ id: 's3', turns: 1 });
    expect(await (await get(app, 'sessions/s3/graph', auth)).json()).toMatchObject({ rootId: 's3', nodes: [{ id: 's3', kind: 'session' }] });
    expect((await get(app, 'sessions/nope/graph', auth)).status).toBe(404);
    expect(summary.stamp).toMatch(/^1-/);
    expect((await get(app, 'sessions/nope', auth)).status).toBe(404);
    const stamp = (await (await get(app, 'sessions/stamp', auth)).json()) as { stamp: string };
    expect(stamp.stamp).toMatch(/^60:/);
  });

  it('serves bounded pages of session events and clamps bad cursors', async () => {
    const db = openDatabase(path.join(dir, 'acc.db'));
    const insert = db.$sqlite.prepare(
      `INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool) VALUES (?, 's1', ?, ?, 'tool.call', 'n', 'Read')`
    );
    for (let i = 1; i <= 7; i++) insert.run(`e${i}`, i, NOW.toISOString());
    closeDatabase(db);
    const app = createApp(container(), 't', { reads: services() });
    const page = (await (await get(app, 'sessions/s1/events?after=2&limit=3', auth)).json()) as { rows: { seq: number }[]; last: number; more: boolean };
    expect(page.rows.map((row) => row.seq)).toEqual([3, 4, 5]);
    expect(page).toMatchObject({ last: 5, more: true });
    const bad = (await (await get(app, 'sessions/s1/events?after=-4&limit=abc', auth)).json()) as { rows: unknown[] };
    expect(bad.rows).toHaveLength(7);
    expect(await (await get(app, 'sessions/none/events', auth)).json()).toMatchObject({ rows: [], more: false });
  });
});

describe('workspaces routes', () => {
  const services = () => createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false });
  function seed() {
    const db = openDatabase(path.join(dir, 'acc.db'));
    const sql = db.$sqlite;
    for (const id of ['a', 'b']) {
      sql.prepare("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES (?, ?, 'local', 'hybrid', 't')").run(id, `/w/${id}`);
      sql
        .prepare(
          "INSERT INTO managed_files (workspace_id, path, target_id, sync_run_id, scope, hash, status) VALUES (?, 'x.md', 'kiro', 'r', 'repo', 'h', 'drift')"
        )
        .run(id);
    }
    closeDatabase(db);
  }

  it('answer 503 while no database exists', async () => {
    const app = createApp(container(), 't', { reads: services() });
    expect((await get(app, 'workspaces', auth)).status).toBe(503);
    expect((await get(app, 'workspaces/a', auth)).status).toBe(503);
  });

  it('serve every workspace, one workspace, and 404 for an unknown id', async () => {
    seed();
    const app = createApp(container(), 't', { reads: services() });
    const all = (await (await get(app, 'workspaces', auth)).json()) as { ids: string[]; workspaces: { id: string; drift: number }[]; driftFiles: unknown[] };
    expect(all.workspaces.map((w) => w.id).sort()).toEqual(['a', 'b']);
    expect(all.workspaces[0]?.drift).toBe(1);
    expect(all.driftFiles).toHaveLength(2);
    const one = (await (await get(app, 'workspaces/b', auth)).json()) as { ids: string[]; workspaces: { id: string }[]; driftFiles: unknown[] };
    expect(one.ids.sort()).toEqual(['a', 'b']);
    expect(one.workspaces.map((w) => w.id)).toEqual(['b']);
    expect(one.driftFiles).toHaveLength(1);
    expect((await get(app, 'workspaces/nope', auth)).status).toBe(404);
  });
});

describe('library switches route', () => {
  const page = (offset: number, limit: number) => ({ offset, limit, skills: ['a', 'b', 'c'].slice(offset, offset + limit) });

  it('answers 503 when the host injected no reader', async () => {
    const reads = createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false });
    const app = createApp(container(), 't', { reads });
    expect((await get(app, 'library/switches', auth)).status).toBe(503);
  });

  it('passes offset and limit through, caps the limit at 500 and ignores junk', async () => {
    const calls: [number, number][] = [];
    const reads = createReadServices({
      home: dir,
      root: dir,
      doctor: () => [],
      acp: () => false,
      switches: (offset, limit) => {
        calls.push([offset, limit]);
        return page(offset, limit);
      },
    });
    const app = createApp(container(), 't', { reads });
    expect(await (await get(app, 'library/switches?offset=1&limit=1', auth)).json()).toEqual({ offset: 1, limit: 1, skills: ['b'] });
    await get(app, 'library/switches?limit=99999', auth);
    await get(app, 'library/switches?offset=-3&limit=abc', auth);
    await get(app, 'library/switches', auth);
    expect(calls).toEqual([
      [1, 1],
      [0, 500],
      [0, 100],
      [0, 100],
    ]);
  });

  it('answers 503 when the reader throws', async () => {
    const reads = createReadServices({
      home: dir,
      root: dir,
      doctor: () => [],
      acp: () => false,
      switches: () => {
        throw new Error('boom');
      },
    });
    const app = createApp(container(), 't', { reads });
    expect((await get(app, 'library/switches', auth)).status).toBe(503);
  });
});

describe('library prompts and agents routes', () => {
  const services = () => createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false });

  it('answer empty lists when the registry has nothing', async () => {
    const app = createApp(container(), 't', { reads: services() });
    expect(await (await get(app, 'library/prompts', auth)).json()).toEqual({ prompts: [], enabled: [] });
    expect(await (await get(app, 'library/agents', auth)).json()).toEqual({ agents: [], enabled: [] });
  });

  it('previews tier warnings and pins only the reviewed team for an active workspace', async () => {
    const db = openDatabase(path.join(dir, 'acc.db'));
    try {
      db.$sqlite.exec("INSERT INTO workspaces(id,path,delivery,content_mode,updated_at) VALUES ('app','app','local','hybrid','now')");
    } finally {
      closeDatabase(db);
    }
    fs.mkdirSync(path.join(dir, 'teams'));
    fs.writeFileSync(
      path.join(dir, 'teams', 'web.yaml'),
      'schemaVersion: 1\nid: web\nroles: {helper: {description: Helps, position: specialist, prompt: Review}}'
    );
    const reads = services();
    const preview = await reads.team('app', 'web');
    expect(preview?.roles[0]).toMatchObject({ position: 'specialist', body: 'Review' });
    expect(preview?.roles[0]?.models.find((m) => m.tool === 'codex')?.warning).toBeTruthy();
    expect(await reads.team('app', 'web', 'wrong')).toBeNull();
    expect(fs.existsSync(path.join(dir, 'roles.yaml'))).toBe(false);
    await reads.team('app', 'web', preview!.digest);
    expect((await reads.team('app'))?.active).toBe('web');
  });
  it('serve sorted prompts with placeholders, agents, and enabled targets in display order', async () => {
    fs.writeFileSync(
      path.join(dir, 'acc.config.yaml'),
      'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local }\ntargets:\n  - { id: kiro, use: builtin:kiro, enabled: true }\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: codex, use: builtin:codex, enabled: false }\n'
    );
    fs.mkdirSync(path.join(dir, 'registry', 'prompts'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'registry', 'agents'), { recursive: true });
    for (const id of ['zeta', 'alpha']) {
      fs.writeFileSync(
        path.join(dir, 'registry', 'prompts', `${id}.md`),
        `---\nid: ${id}\ntitle: T ${id}\ndescription: D ${id}\n---\nDo {{ topic }} and {{topic}} then {{other}}\n`
      );
    }
    fs.writeFileSync(path.join(dir, 'registry', 'agents', 'helper.md'), '---\nname: helper\ndescription: Helps\ntools: [read]\n---\nHelp.\n');
    const app = createApp(container(), 't', { reads: services() });
    const prompts = (await (await get(app, 'library/prompts', auth)).json()) as {
      prompts: { id: string; args: string[]; body: string; path: string }[];
      enabled: string[];
    };
    expect(prompts.prompts.map((p) => p.id)).toEqual(['alpha', 'zeta']);
    expect(prompts.prompts[0]?.args).toEqual(['topic', 'other']);
    expect(prompts.prompts[0]?.path).toBe('registry/prompts/alpha.md');
    expect(prompts.enabled).toEqual(['cursor', 'kiro']);
    const agents = (await (await get(app, 'library/agents', auth)).json()) as { agents: { name: string; model: string | null; body: string }[] };
    expect(agents.agents).toEqual([expect.objectContaining({ name: 'helper', model: null, body: 'Help.' })]);
  });

  it('add the prompts of an added home, with their home: path', async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-reads-home-'));
    try {
      fs.mkdirSync(path.join(homeDir, 'registry', 'prompts'), { recursive: true });
      fs.writeFileSync(path.join(homeDir, 'acc.home.yaml'), 'schemaVersion: 1\nid: acme\n');
      fs.writeFileSync(path.join(homeDir, 'registry', 'prompts', 'shared.md'), '---\nid: shared\ntitle: Shared\ndescription: D\n---\nShare it\n');
      fs.writeFileSync(path.join(dir, 'machine.yaml'), `homes:\n  - id: acme\n    dir: ${JSON.stringify(homeDir)}\n`);
      const app = createApp(container(), 't', { reads: services() });
      const prompts = (await (await get(app, 'library/prompts', auth)).json()) as { prompts: { id: string; path: string }[] };
      expect(prompts.prompts).toEqual([expect.objectContaining({ id: 'shared', path: 'home:acme/registry/prompts/shared.md' })]);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });
});

describe('library tools route', () => {
  const services = () => createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false });

  it('answers an empty list when the registry has no tools', async () => {
    const app = createApp(container(), 't', { reads: services() });
    expect(await (await get(app, 'library/tools', auth)).json()).toEqual({ tools: [], workspaceCount: 0, error: null });
  });

  it('lists tools with machine state and reports an invalid registry file as error', async () => {
    fs.mkdirSync(path.join(dir, 'registry', 'tools'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'registry', 'tools', 'demo.yaml'),
      'id: demo\nname: Demo\ndescription: A demo.\nversion: 1.2.3\ndefault: true\nkinds: [cli, mcp]\ninstall: { method: npm, package: demo-pkg, bin: demo }\nmcp: { command: demo, args: [serve], gateway: true }\n'
    );
    fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tools', 'state.json'), JSON.stringify({ tools: { demo: { version: '1.2.0', installedAt: '2026-01-01T00:00:00.000Z' } } }));
    const app = createApp(container(), 't', { reads: services() });
    const ok = (await (await get(app, 'library/tools', auth)).json()) as { tools: object[]; error: string | null };
    expect(ok.error).toBeNull();
    expect(ok.tools).toEqual([
      expect.objectContaining({
        id: 'demo',
        installed: '1.2.0',
        defaultOn: true,
        install: { method: 'npm', package: 'demo-pkg' },
        mcp: { target: 'demo serve', transport: 'stdio', gateway: true },
        workspaces: [],
      }),
    ]);
    fs.writeFileSync(path.join(dir, 'registry', 'tools', 'bad.yaml'), 'id: bad\nname: Bad\n');
    const bad = (await (await get(app, 'library/tools', auth)).json()) as { tools: object[]; error: string | null };
    expect(bad.tools).toEqual([]);
    expect(bad.error).toContain('bad.yaml');
  });
});

describe('memory routes', () => {
  const services = () => createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false });
  const seed = () => {
    const db = openDatabase(path.join(dir, 'acc.db'));
    try {
      const first = addMemory(db, { text: 'Run pnpm test before pushing', type: 'convention', scope: 'global', method: 'user' });
      addMemory(db, { text: 'Hydration fix for Apollo', type: 'fix', scope: 'repo', workspace: 'eshop', method: 'user' });
      return first.memory.id;
    } finally {
      closeDatabase(db);
    }
  };

  it('answer 503 for an empty home (no database) and 404 for an unknown memory', async () => {
    const app = createApp(container(), 't', { reads: services() });
    expect((await get(app, 'memory/list', auth)).status).toBe(503);
    expect((await get(app, 'memory/settings', auth)).status).toBe(503);
    expect((await get(app, 'memory/export', auth)).status).toBe(503);
    expect((await get(app, 'memory/items/nope', auth)).status).toBe(404);
  });

  it('list one page with the URL filters, and show detail, repo, settings and recalls', async () => {
    const id = seed();
    const app = createApp(container(), 't', { reads: services() });
    const list = (await (await get(app, 'memory/list', auth)).json()) as { rows: { id: string }[]; total: number; pageSize: number; tab: string };
    expect(list).toMatchObject({ total: 2, pageSize: 50, tab: 'all' });
    const repoOnly = (await (await get(app, 'memory/list?scope=repo&tab=bogus', auth)).json()) as { rows: { text: string }[]; tab: string };
    expect(repoOnly.tab).toBe('all');
    expect(repoOnly.rows.map((row) => row.text)).toEqual(['Hydration fix for Apollo']);
    const detail = (await (await get(app, `memory/items/${id}`, auth)).json()) as { memory: { text: string }; versions: unknown[] };
    expect(detail.memory.text).toBe('Run pnpm test before pushing');
    expect(detail.versions).toHaveLength(1);
    const repo = (await (await get(app, 'memory/repos/eshop', auth)).json()) as { workspace: string; total: number };
    expect(repo).toMatchObject({ workspace: 'eshop', total: 2 });
    const settings = (await (await get(app, 'memory/settings', auth)).json()) as { global: { enabled: boolean } };
    expect(settings.global.enabled).toBe(true);
    const recalls = (await (await get(app, 'memory/sessions/s1/recalls', auth)).json()) as { rows: unknown[] };
    expect(recalls.rows).toEqual([]);
  });

  it('export json or markdown, filter by repo, and reject a bad repo id', async () => {
    seed();
    const app = createApp(container(), 't', { reads: services() });
    const json = (await (await get(app, 'memory/export?format=json&repo=eshop', auth)).json()) as { format: string; body: string };
    expect(json.format).toBe('json');
    expect(JSON.parse(json.body).memories.map((m: { text: string }) => m.text)).toEqual(['Hydration fix for Apollo']);
    const md = (await (await get(app, 'memory/export?format=md', auth)).json()) as { format: string; body: string };
    expect(md.format).toBe('md');
    expect(md.body).toContain('Run pnpm test before pushing');
    expect((await get(app, 'memory/export?repo=../x', auth)).status).toBe(400);
  });
});

describe('insights and budget routes', () => {
  const zero = { rules: 0, skills: 0, mcp: 0, memory: 0, handoff: 0 };
  const services = () => createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false, now: () => new Date('2026-03-10T12:00:00Z') });

  it('answer 503 for an empty home and 400 for a bad range or workspace id', async () => {
    const app = createApp(container(), 't', { reads: services() });
    expect((await get(app, 'insights?from=2026-03-01&to=2026-03-10', auth)).status).toBe(503);
    expect((await get(app, 'budget/thresholds', auth)).status).toBe(503);
    expect((await get(app, 'budget/trend/a', auth)).status).toBe(503);
    expect((await get(app, 'insights', auth)).status).toBe(400);
    expect((await get(app, 'insights?from=2026-02-31&to=2026-03-10', auth)).status).toBe(400);
    expect((await get(app, 'insights?from=x&to=y', auth)).status).toBe(400);
    expect((await get(app, 'budget/trend/a%20b', auth)).status).toBe(400);
  });

  it('serve the insights tables of a range, the thresholds and the 30-day trend', async () => {
    const db = openDatabase(path.join(dir, 'acc.db'));
    try {
      db.$sqlite
        .prepare(
          "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, turns, tool_calls) VALUES ('s1', 'kiro', 's1', 'app', 'm1', '2026-03-09T10:00:00.000Z', '2026-03-09T10:05:00.000Z', 'ended', 3, 1)"
        )
        .run();
      setBudgetThreshold(db, 'rules', 7000);
      saveBudgetSnapshot(db, 'app', 'kiro', { ...zero, rules: 100, skills: 50 }, new Date('2026-03-09T00:00:00Z'));
      saveBudgetSnapshot(db, 'app', 'kiro', { ...zero, rules: 120, skills: 50 }, new Date('2026-03-10T00:00:00Z'));
      saveBudgetSnapshot(db, 'app', 'kiro', { ...zero, rules: 999 }, new Date('2025-12-01T00:00:00Z'));
    } finally {
      closeDatabase(db);
    }
    const app = createApp(container(), 't', { reads: services() });
    const insights = (await (await get(app, 'insights?from=2026-03-01&to=2026-03-10', auth)).json()) as { totals: { sessions: number; turns: number } };
    expect(insights.totals).toMatchObject({ sessions: 1, turns: 3 });
    const none = (await (await get(app, 'insights?from=2026-02-01&to=2026-02-10', auth)).json()) as { totals: { sessions: number } };
    expect(none.totals.sessions).toBe(0);
    const thresholds = (await (await get(app, 'budget/thresholds', auth)).json()) as { rules: number };
    expect(thresholds.rules).toBe(7000);
    const trend = (await (await get(app, 'budget/trend/app', auth)).json()) as { workspaceId: string; trend: Record<string, { day: string; total: number }[]> };
    expect(trend.workspaceId).toBe('app');
    expect(trend.trend.kiro).toEqual([
      { day: '2026-03-09', total: 150 },
      { day: '2026-03-10', total: 170 },
    ]);
    expect((await (await get(app, 'budget/trend/other', auth)).json()) as object).toEqual({ workspaceId: 'other', trend: {} });
  });
});

describe('integrations and speckit routes', () => {
  it('answer 503 when the host injected no readers or a reader throws', async () => {
    const plain = createApp(container(), 't', { reads: createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false }) });
    for (const route of ['integrations/targets', 'integrations/mcp', 'speckit', 'speckit/extensions']) expect((await get(plain, route, auth)).status).toBe(503);
    const boom = () => {
      throw new Error('boom');
    };
    const failing = createApp(container(), 't', {
      reads: createReadServices({
        home: dir,
        root: dir,
        doctor: () => [],
        acp: () => false,
        integrations: { targets: async () => boom(), mcp: async () => boom(), speckit: async () => boom(), extensions: boom },
      }),
    });
    for (const route of ['integrations/targets', 'integrations/mcp', 'speckit', 'speckit/extensions'])
      expect((await get(failing, route, auth)).status).toBe(503);
  });

  it('hand the current dashboard snapshot to each reader and serve its answer', async () => {
    const db = openDatabase(path.join(dir, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', '/x', NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run();
    closeDatabase(db);
    const seen: string[][] = [];
    const reader = (name: string) => async (dash: { repos: { id: string }[] }) => {
      seen.push(dash.repos.map((repo) => repo.id));
      return { name };
    };
    const app = createApp(container(), 't', {
      reads: createReadServices({
        home: dir,
        root: dir,
        doctor: () => [],
        acp: () => false,
        integrations: {
          targets: reader('targets'),
          mcp: reader('mcp'),
          speckit: reader('speckit'),
          extensions: () => [{ id: 'security-review', title: null, files: [] }],
        },
      }),
    });
    expect(await (await get(app, 'integrations/targets', auth)).json()).toEqual({ name: 'targets' });
    expect(await (await get(app, 'integrations/mcp', auth)).json()).toEqual({ name: 'mcp' });
    expect(await (await get(app, 'speckit', auth)).json()).toEqual({ name: 'speckit' });
    expect(await (await get(app, 'speckit/extensions', auth)).json()).toEqual([{ id: 'security-review', title: null, files: [] }]);
    expect(seen).toEqual([['app'], ['app'], ['app']]);
  });
});

describe('handoff and threads routes', () => {
  const NOW = new Date('2026-11-02T10:00:00Z');
  const services = () => createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false, now: () => NOW });
  function seed() {
    const db = openDatabase(path.join(dir, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(dir);
    saveNarrative(db, dir, { workspaceId: 'app', branch: 'feature/x', narrative: { goal: 'Ship it', next: 'Write tests', done: 'Button' }, tool: 'kiro' });
    closeDatabase(db);
  }

  it('answer 503 for an empty home and 400 for a bad workspace id', async () => {
    const app = createApp(container(), 't', { reads: services() });
    for (const route of ['handoffs/switches', 'handoffs/repos/app', 'handoffs/repos/app/sessions/s1', 'threads'])
      expect((await get(app, route, auth)).status).toBe(503);
    expect((await get(app, 'handoffs/repos/a%20b', auth)).status).toBe(400);
    expect((await get(app, 'handoffs/repos/a%20b/sessions/s1', auth)).status).toBe(400);
  });

  it('serve the repo card, the session card, threads and switches, and honor a repo that turned handoff off', async () => {
    seed();
    const app = createApp(container(), 't', { reads: services() });
    const repo = (await (await get(app, 'handoffs/repos/app', auth)).json()) as {
      state: string;
      nowMs: number;
      data: { branch: string; goal: string; next: string };
    };
    expect(repo).toMatchObject({ state: 'ok', nowMs: NOW.getTime(), data: { branch: 'feature/x', goal: 'Ship it', next: 'Write tests' } });
    expect(await (await get(app, 'handoffs/repos/app/sessions/unknown', auth)).json()).toEqual({ state: 'none', workspace: 'app' });
    const threads = (await (await get(app, 'threads', auth)).json()) as { nowMs: number; threads: { branch: string }[] };
    expect(threads.threads.map((thread) => thread.branch)).toEqual(['feature/x']);
    expect(await (await get(app, 'handoffs/switches', auth)).json()).toMatchObject({
      enabled: true,
      summarizeTool: 'kiro',
      repos: [{ workspace: 'app', enabled: true }],
    });
    const db = openDatabase(path.join(dir, 'acc.db'));
    setHandoffSetting(db, 'app', 'enabled', 'off');
    closeDatabase(db);
    expect(await (await get(app, 'handoffs/repos/app', auth)).json()).toEqual({ state: 'off', workspace: 'app' });
    expect(await (await get(app, 'handoffs/repos/app/sessions/s1', auth)).json()).toEqual({ state: 'off', workspace: 'app' });
    expect(((await (await get(app, 'threads', auth)).json()) as { threads: unknown[] }).threads).toEqual([]);
  });
});

describe('docs route', () => {
  it('serves the markdown of both languages from docs/features under the registry root', async () => {
    fs.mkdirSync(path.join(dir, 'docs', 'features', 'vi'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'docs', 'features', 'en'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'features', 'vi', 'index.md'), '# Xin chao\n');
    fs.writeFileSync(path.join(dir, 'docs', 'features', 'en', 'index.md'), '# Hello\n');
    const app = createApp(container(), 't', { reads: createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false }) });
    expect(await (await get(app, 'docs', auth)).json()).toEqual({
      files: [
        { slug: 'index', locale: 'vi', raw: '# Xin chao\n' },
        { slug: 'index', locale: 'en', raw: '# Hello\n' },
      ],
    });
  });
});
