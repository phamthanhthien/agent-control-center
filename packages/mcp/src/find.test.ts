import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, registryIndexInfo, setLoadOverride, setSwitch, writeProjectOnly } from '@acc/db';
import { createServer } from './server.js';
import { artifactIdsOf } from './telemetry.js';
import { findContent, getAgent, getSkill, getSkills, searchContent } from './tools.js';

const saved = process.env.ACC_HOME;
let fixture: string;
let accHome: string;
let client: Client | undefined;

function put(base: string, file: string, text: string): string {
  const full = path.join(base, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
  return full;
}

const dbFile = (): string => path.join(accHome, 'acc.db');
const alpha = { workspaceId: 'alpha' };
const context = { source: 'cli' as const, machineId: 'test' };
const builds = (key = 'workspace:alpha'): number => registryIndexInfo(dbFile(), key)?.builds ?? 0;
const ids = (result: { hits: { id: string }[] }): string[] => result.hits.map((hit) => hit.id);

function withDb<T>(run: (db: ReturnType<typeof openDatabase>) => T): T {
  const db = openDatabase(dbFile());
  try {
    return run(db);
  } finally {
    closeDatabase(db);
  }
}

beforeEach(() => {
  fixture = mkdtempSync(path.join(tmpdir(), 'acc-find-root-'));
  accHome = mkdtempSync(path.join(tmpdir(), 'acc-find-home-'));
  process.env.ACC_HOME = accHome;
  put(fixture, 'acc.config.yaml', 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n');
  put(
    fixture,
    'registry/rules/docs.md',
    '---\nid: docs-english\ntitle: Docs in English\ndescription: Write documentation in English\nactivation: always\n---\nAll docs are written in English.\n'
  );
  put(
    fixture,
    'registry/rules/ts.md',
    '---\nid: typescript-style\ntitle: TypeScript style\ndescription: Style of TypeScript files\nactivation: glob\nglobs:\n  - "**/*.ts"\n---\nPrefer named exports in TypeScript.\n'
  );
  put(
    fixture,
    'registry/rules/sql.md',
    '---\nid: sql-style\ntitle: SQL style\nactivation: glob\nglobs:\n  - "**/*.sql"\n---\nPrefer lowercase keywords in SQL.\n'
  );
  put(
    fixture,
    'registry/skills/daily-report/SKILL.md',
    '---\nname: daily-report\ndescription: Write the daily report of the work done\n---\nSummarize the day for the team.\n'
  );
  put(fixture, 'registry/skills/ui-kit/SKILL.md', '---\nname: ui-kit\ndescription: Dùng khi thiết kế giao diện\n---\nBuild the screen from the kit.\n');
  put(fixture, 'registry/skills/report-audit/SKILL.md', '---\nname: report-audit\ndescription: Audit a report for mistakes\n---\nCheck every number.\n');
  put(fixture, 'registry/prompts/plan.md', '---\nid: plan-review\ntitle: Plan review\n---\nReview the report plan.\n');
  put(
    fixture,
    'registry/agents/planner.md',
    '---\nname: planner\ndescription: Plans a report before the work starts\nroleType: planner\n---\nYou plan the work. Never edit files.\n'
  );
  put(fixture, 'registry/agents/builder.md', '---\nname: builder\ndescription: Builds the feature\nroleType: worker\n---\nYou build it.\n');
  put(
    accHome,
    'project/alpha/corp.md',
    '---\nid: corp-standard\ntitle: Corp standard\ndescription: Company report format\nactivation: always\n---\nCompany standard.\n'
  );
  withDb((db) => {
    const insert = db.$sqlite.prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    );
    insert.run('alpha', path.join(accHome, 'repo-alpha'));
    insert.run('beta', path.join(accHome, 'repo-beta'));
  });
});

afterEach(async () => {
  await client?.close();
  client = undefined;
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
  rmSync(fixture, { recursive: true, force: true });
  rmSync(accHome, { recursive: true, force: true });
});

describe('find_skill', () => {
  it('returns hits without bodies, with delivery and source', () => {
    const result = findContent(fixture, 'skill', { query: 'daily report' }, alpha);
    expect(ids(result)).toEqual(['daily-report']);
    expect(result.hits[0]).toEqual({
      id: 'daily-report',
      kind: 'skill',
      title: 'daily-report',
      description: 'Write the daily report of the work done',
      snippet: expect.any(String),
      delivery: 'native',
      source: 'registry',
    });
    expect(result.hits[0]).not.toHaveProperty('body');
    expect(result.hits[0]?.snippet.split(/\s+/).length).toBeLessThanOrEqual(40);
    expect(result.hint).toBeUndefined();
  });

  it('searches only skills, not rules, prompts or agents', () => {
    expect(ids(findContent(fixture, 'skill', { query: 'report' }, alpha)).sort()).toEqual(['daily-report', 'report-audit']);
  });

  it('ignores accents in the query and the text', () => {
    for (const query of ['thiết kế', 'thiet ke', 'THIẾT KẾ']) expect(ids(findContent(fixture, 'skill', { query }, alpha))).toEqual(['ui-kit']);
  });

  it('merges several queries without repeats, and caps limit', () => {
    const merged = findContent(fixture, 'skill', { query: 'daily', queries: ['report', 'audit', 'daily'] }, alpha);
    expect(ids(merged)).toEqual(['daily-report', 'report-audit']);
    expect(findContent(fixture, 'skill', { query: 'report', limit: 1 }, alpha).hits).toHaveLength(1);
    expect(findContent(fixture, 'skill', { query: 'report', queries: ['a', 'b', 'c', 'd', 'e', 'ui'], limit: 99 }, alpha).hits.length).toBeLessThanOrEqual(20);
  });

  it('lists the skills by title for an empty query', () => {
    expect(ids(findContent(fixture, 'skill', { query: '' }, alpha))).toEqual(['daily-report', 'report-audit', 'ui-kit']);
    expect(ids(findContent(fixture, 'skill', {}, alpha))).toEqual(['daily-report', 'report-audit', 'ui-kit']);
  });

  it('gives a hint and no hits when nothing matches', () => {
    const result = findContent(fixture, 'skill', { query: 'zzzz' }, alpha);
    expect(result.hits).toEqual([]);
    expect(result.hint).toMatch(/find_skill/);
  });

  it('marks a skill this workspace loads on demand as served by the gateway', () => {
    withDb((db) => setLoadOverride(db, 'alpha', 'skill', 'daily-report', 'on-demand'));
    expect(findContent(fixture, 'skill', { query: 'daily' }, alpha).hits[0]?.delivery).toBe('gateway');
    expect(findContent(fixture, 'skill', { query: 'daily' }, { workspaceId: 'beta' }).hits[0]?.delivery).toBe('native');
  });

  it('answers empty when ACC is off, and hides global skills in project-only mode', () => {
    expect(findContent(fixture, 'skill', { query: 'report' }, { workspaceId: 'alpha', off: true }).hits).toEqual([]);
    withDb((db) => writeProjectOnly(db, 'alpha', true, [{ kind: 'skill', id: 'ui-kit' }]));
    expect(ids(findContent(fixture, 'skill', { query: '' }, alpha))).toEqual(['ui-kit']);
    expect(ids(findContent(fixture, 'skill', { query: '' }, { workspaceId: 'beta' }))).toHaveLength(3);
  });

  it('does not list a skill that is switched off for the workspace', () => {
    withDb((db) => setSwitch(db, { kind: 'skill', id: 'ui-kit', workspaceId: 'alpha', state: 'off' }, context));
    expect(ids(findContent(fixture, 'skill', { query: '' }, alpha))).toEqual(['daily-report', 'report-audit']);
  });
});

describe('find_rule', () => {
  it('finds rules by title, description and body, with the project rule marked as project', () => {
    expect(ids(findContent(fixture, 'rule', { query: 'english' }, alpha))).toEqual(['docs-english']);
    const corp = findContent(fixture, 'rule', { query: 'company' }, alpha).hits[0];
    expect(corp).toMatchObject({ id: 'corp-standard', kind: 'rule', source: 'project', delivery: 'native' });
    expect(corp).not.toHaveProperty('body');
  });

  it('keeps the rules whose globs match the path, like get_rules', () => {
    const all = findContent(fixture, 'rule', { query: 'prefer' }, alpha);
    expect(ids(all).sort()).toEqual(['sql-style', 'typescript-style']);
    expect(ids(findContent(fixture, 'rule', { query: 'prefer', path: path.join('src', 'index.ts') }, alpha))).toEqual(['typescript-style']);
    expect(ids(findContent(fixture, 'rule', { query: 'prefer', path: 'db/schema.sql' }, alpha))).toEqual(['sql-style']);
    expect(findContent(fixture, 'rule', { query: 'prefer', path: 'README.md' }, alpha).hits).toEqual([]);
  });

  it('keeps always-on rules when a path is given', () => {
    expect(ids(findContent(fixture, 'rule', { query: 'english', path: 'src/index.ts' }, alpha))).toEqual(['docs-english']);
  });

  it('marks a rule loaded on demand as served by the gateway', () => {
    withDb((db) => setLoadOverride(db, 'alpha', 'rule', 'docs-english', 'on-demand'));
    expect(findContent(fixture, 'rule', { query: 'english' }, alpha).hits[0]?.delivery).toBe('gateway');
  });
});

describe('find_agent and get_agent', () => {
  it('finds a role by name, type and description', () => {
    expect(ids(findContent(fixture, 'agent', { query: 'planner' }, alpha))).toEqual(['planner']);
    expect(ids(findContent(fixture, 'agent', { query: 'worker' }, alpha))).toEqual(['builder']);
    expect(ids(findContent(fixture, 'agent', { query: 'report' }, alpha))).toEqual(['planner']);
    expect(findContent(fixture, 'agent', { query: 'planner' }, alpha).hits[0]).toMatchObject({ kind: 'agent', source: 'registry', delivery: 'gateway' });
    expect(ids(findContent(fixture, 'agent', { query: 'never edit files' }, alpha))).toEqual([]);
  });

  it('does not find a role that is switched off in roles.yaml', () => {
    put(accHome, 'roles.yaml', 'schemaVersion: 1\nroles:\n  builder:\n    enabled: false\n');
    expect(ids(findContent(fixture, 'agent', { query: '' }, alpha))).toEqual(['planner']);
    expect(getAgent(fixture, 'builder', alpha)).toEqual({ error: 'unknown agent builder' });
  });

  it('returns the card with a start_session template for a caller without a native subagent', () => {
    const card = getAgent(fixture, 'planner', alpha, 'cursor');
    expect(card).toEqual({
      id: 'planner',
      roleType: 'planner',
      description: 'Plans a report before the work starts',
      body: 'You plan the work. Never edit files.',
      model: 'strong',
      effort: 'high',
      tools: ['read', 'grep', 'glob', 'web-fetch', 'web-search'],
      readonly: true,
      use: { startSession: { agent: 'cursor', readonly: true, promptPrefix: 'You plan the work. Never edit files.' } },
    });
  });

  it('names the native subagent for Claude Code once the workspace exports its roles', () => {
    expect(getAgent(fixture, 'planner', alpha, 'claude-code')).toMatchObject({ use: { startSession: { agent: 'claude' } } });
    put(accHome, 'roles.yaml', 'schemaVersion: 1\nworkspaces:\n  alpha:\n    export:\n      claude-code: true\n    only:\n      - planner\n');
    expect(getAgent(fixture, 'planner', alpha, 'claude-code')).toMatchObject({ use: { native: 'planner' } });
    expect(getAgent(fixture, 'planner', alpha, 'kiro')).toMatchObject({ use: { startSession: { agent: 'kiro' } } });
    expect(getAgent(fixture, 'builder', alpha, 'claude-code')).toMatchObject({ use: { startSession: { agent: 'claude' } } });
    expect(findContent(fixture, 'agent', { query: 'planner' }, alpha).hits[0]?.delivery).toBe('native');
    expect(findContent(fixture, 'agent', { query: 'builder' }, alpha).hits[0]?.delivery).toBe('gateway');
  });

  it('reports an unknown id, and answers an error when ACC is off', () => {
    expect(getAgent(fixture, 'nobody', alpha)).toEqual({ error: 'unknown agent nobody' });
    expect(getAgent(fixture, 'planner', { workspaceId: 'alpha', off: true })).toEqual({ error: 'ACC is off for this repo.' });
  });
});

describe('get_skill with ids', () => {
  it('keeps the shape of a single id', () => {
    expect(getSkill(fixture, 'daily-report', alpha)).toEqual({
      rulesVersion: '1.0.0',
      name: 'daily-report',
      description: 'Write the daily report of the work done',
      body: 'Summarize the day for the team.',
    });
  });

  it('loads several skills in the order asked, with an error entry for an unknown one', () => {
    const result = getSkills(fixture, ['ui-kit', 'nope', 'daily-report', 'ui-kit'], alpha);
    expect(result.skills.map((skill) => ('name' in skill ? skill.name : skill.id))).toEqual(['ui-kit', 'nope', 'daily-report']);
    expect(result.skills[1]).toEqual({ id: 'nope', error: 'unknown skill nope' });
    expect(result.skills[0]).toMatchObject({ body: 'Build the screen from the kit.' });
    expect(result).not.toHaveProperty('notLoaded');
  });

  it('loads at most five and lists the rest', () => {
    const result = getSkills(fixture, ['a', 'b', 'c', 'd', 'e', 'f', 'g'], alpha);
    expect(result.skills).toHaveLength(5);
    expect(result.notLoaded).toEqual(['f', 'g']);
  });
});

describe('search (deprecated)', () => {
  it('keeps its shape and does not return agents', () => {
    const { hits } = searchContent(fixture, 'report', undefined, alpha);
    expect(hits.map((hit) => hit.id).sort()).toEqual(['corp-standard', 'daily-report', 'plan-review', 'report-audit']);
    for (const hit of hits) expect(Object.keys(hit).sort()).toEqual(['description', 'id', 'kind', 'snippet', 'title']);
    expect(searchContent(fixture, 'report', 'skill', alpha).hits.map((hit) => hit.kind)).toEqual(['skill', 'skill']);
    expect(searchContent(fixture, 'planner', 'agent', alpha).hits).toEqual([]);
    expect(searchContent(fixture, 'planner', undefined, alpha).hits).toEqual([]);
  });
});

describe('search index fingerprint', () => {
  it('builds the index once and not again while nothing changed', () => {
    expect(builds()).toBe(0);
    findContent(fixture, 'skill', { query: 'report' }, alpha);
    expect(builds()).toBe(1);
    findContent(fixture, 'skill', { query: 'audit' }, alpha);
    findContent(fixture, 'rule', { query: 'english' }, alpha);
    findContent(fixture, 'agent', { query: 'planner' }, alpha);
    searchContent(fixture, 'report', undefined, alpha);
    expect(builds()).toBe(1);
  });

  it('rebuilds after a registry file is edited or added', () => {
    findContent(fixture, 'skill', { query: 'report' }, alpha);
    const file = put(fixture, 'registry/skills/ui-kit/SKILL.md', '---\nname: ui-kit\ndescription: Dùng khi thiết kế giao diện web\n---\nBuild the screen.\n');
    const later = new Date(Date.now() + 60_000);
    utimesSync(file, later, later);
    expect(findContent(fixture, 'skill', { query: 'web' }, alpha).hits[0]?.id).toBe('ui-kit');
    expect(builds()).toBe(2);
    put(fixture, 'registry/skills/new-skill/SKILL.md', '---\nname: new-skill\ndescription: Something brand new\n---\nBody.\n');
    expect(ids(findContent(fixture, 'skill', { query: 'brand' }, alpha))).toEqual(['new-skill']);
    expect(builds()).toBe(3);
  });

  it('rebuilds after a switch, a project-only change or an on-demand choice, and after roles.yaml changes', () => {
    findContent(fixture, 'skill', { query: 'report' }, alpha);
    withDb((db) => setSwitch(db, { kind: 'skill', id: 'ui-kit', workspaceId: 'alpha', state: 'off' }, context));
    findContent(fixture, 'skill', { query: 'report' }, alpha);
    expect(builds()).toBe(2);
    withDb((db) => writeProjectOnly(db, 'alpha', false, []));
    withDb((db) => setLoadOverride(db, 'alpha', 'skill', 'daily-report', 'on-demand'));
    findContent(fixture, 'skill', { query: 'report' }, alpha);
    expect(builds()).toBe(3);
    put(accHome, 'roles.yaml', 'schemaVersion: 1\nroles:\n  builder:\n    enabled: false\n');
    findContent(fixture, 'agent', { query: 'x' }, alpha);
    expect(builds()).toBe(4);
    findContent(fixture, 'agent', { query: 'x' }, alpha);
    expect(builds()).toBe(4);
  });

  it('keeps one index per workspace, so two workspaces do not rebuild each other', () => {
    findContent(fixture, 'skill', { query: 'report' }, alpha);
    findContent(fixture, 'skill', { query: 'report' }, { workspaceId: 'beta' });
    findContent(fixture, 'skill', { query: 'report' }, alpha);
    findContent(fixture, 'skill', { query: 'report' }, { workspaceId: 'beta' });
    findContent(fixture, 'skill', { query: 'report' }, { global: true });
    findContent(fixture, 'skill', { query: 'report' }, { global: true });
    expect(builds('workspace:alpha')).toBe(1);
    expect(builds('workspace:beta')).toBe(1);
    expect(builds('global')).toBe(1);
  });
});

describe('artifactIdsOf the new tools', () => {
  it('reads the ids of hits, agent cards and batches of skills', () => {
    expect(artifactIdsOf('find_skill', { query: 'x' }, { hits: [{ id: 'a' }, { id: 'b' }] })).toEqual(['a', 'b']);
    expect(artifactIdsOf('find_rule', {}, { hits: [{ id: 'r' }] })).toEqual(['r']);
    expect(artifactIdsOf('find_agent', {}, { hits: [] })).toEqual([]);
    expect(artifactIdsOf('get_agent', {}, { id: 'planner', body: 'x' })).toEqual(['planner']);
    expect(artifactIdsOf('get_agent', {}, { error: 'unknown agent x' })).toEqual([]);
    expect(artifactIdsOf('get_skill', {}, { skills: [{ name: 'a' }, { id: 'b', error: 'unknown skill b' }, { name: 'c' }] })).toEqual(['a', 'c']);
    expect(artifactIdsOf('get_skill', {}, { name: 'single' })).toEqual(['single']);
    expect(artifactIdsOf('find_skill', {}, null)).toEqual([]);
  });
});

describe('over MCP', () => {
  async function connect(name: string): Promise<Client> {
    const server = createServer(fixture, fixture, alpha);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    client = new Client({ name, version: '0.0.0' });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    return client;
  }
  const json = async (c: Client, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const result = (await c.callTool({ name, arguments: args })) as { content: { text: string }[] };
    return JSON.parse(result.content[0]?.text ?? 'null') as Record<string, unknown>;
  };

  it('serves find_skill, find_rule, find_agent, get_agent and get_skill ids', async () => {
    const c = await connect('claude-code');
    const names = (await c.listTools()).tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['find_skill', 'find_rule', 'find_agent', 'get_agent', 'get_skill', 'search']));
    expect(((await json(c, 'find_skill', { query: 'daily' })) as { hits: { id: string }[] }).hits.map((hit) => hit.id)).toEqual(['daily-report']);
    expect(((await json(c, 'find_rule', { query: 'prefer', path: 'a/b.ts' })) as { hits: { id: string }[] }).hits.map((hit) => hit.id)).toEqual([
      'typescript-style',
    ]);
    expect(((await json(c, 'find_agent', { queries: ['planner', 'builder'] })) as { hits: { id: string }[] }).hits.map((hit) => hit.id)).toEqual([
      'planner',
      'builder',
    ]);
    expect(await json(c, 'get_agent', { id: 'builder' })).toMatchObject({ id: 'builder', use: { startSession: { agent: 'claude', readonly: false } } });
    expect(await json(c, 'get_skill', { id: 'ui-kit' })).toMatchObject({ name: 'ui-kit' });
    expect(((await json(c, 'get_skill', { ids: ['ui-kit', 'daily-report'] })) as { skills: unknown[] }).skills).toHaveLength(2);
    expect(await json(c, 'get_skill', {})).toEqual({ error: 'Pass id (one skill) or ids (up to 5 skills).' });
  });
});
