import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadRegistry, parseAgent } from './load.js';
import { POSITIONS, agentFrontmatterSchema, rolesFileSchema } from './role-schema.js';
import { POSITION_DEFAULTS, mergeTiers, resolveRole, resolveRoles } from './roles.js';
import { loadRoleOverrides } from './roles-file.js';
import {
  MAX_TEAM_FILE_BYTES,
  activeTeamId,
  installTeamText,
  listTeams,
  loadActiveTeam,
  loadTeam,
  loadTeamFile,
  parseTeamText,
  setActiveTeam,
  teamFilePath,
  teamsDir,
} from './team-file.js';
import { STARTABLE_POSITIONS, TEAM_MAX_LIVE_CEILING, teamFileSchema, type TeamFile } from './team-schema.js';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const registry = loadRegistry(ROOT).agents;
const previous = process.env.ACC_HOME;
let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-team-'));
  process.env.ACC_HOME = home;
});
afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
  rmSync(home, { recursive: true, force: true });
});

const agent = (name: string, extra = '', body = 'b') => parseAgent(`---\nname: ${name}\ndescription: d\n${extra}---\n${body}\n`, `${name}.md`);
const team = (roles: TeamFile['roles'], extra: Partial<TeamFile> = {}): TeamFile => ({ schemaVersion: 1, id: 'web-squad', roles, ...extra });
const machine = (text: string) => {
  writeFileSync(path.join(home, 'roles.yaml'), text);
  const loaded = loadRoleOverrides();
  expect(loaded.error).toBeUndefined();
  return loaded.data;
};
const TEAM_YAML = `schemaVersion: 1
id: web-squad
title: Web squad
roles:
  chief: { position: chief }
  director: { position: director, model: balanced }
  ui-specialist: { position: specialist, roleType: worker, description: Builds UI, prompt: "Build the UI." }
tiers:
  codex: { fast: gpt-5-mini, balanced: gpt-5, strong: gpt-5-pro }
limits: { maxLive: 2 }
watchdog: { stuckMinutes: 15 }
`;

describe('position in the schema', () => {
  it('lists the three positions and who may start whom', () => {
    expect(POSITIONS).toEqual(['chief', 'director', 'specialist']);
    expect(STARTABLE_POSITIONS).toEqual({ chief: ['director', 'specialist'], director: ['specialist'], specialist: [] });
  });

  it('accepts a position in a registry file and in a roles.yaml layer, and refuses any other value', () => {
    const base = { name: 'x', description: 'd' };
    for (const position of POSITIONS) expect(agentFrontmatterSchema.safeParse({ ...base, position }).success, position).toBe(true);
    expect(agentFrontmatterSchema.safeParse({ ...base }).success).toBe(true);
    expect(agentFrontmatterSchema.safeParse({ ...base, position: 'boss' }).success).toBe(false);
    expect(agentFrontmatterSchema.safeParse({ ...base, position: 'Chief' }).success).toBe(false);
    expect(rolesFileSchema.safeParse({ schemaVersion: 1, roles: { x: { position: 'director' } } }).success).toBe(true);
    expect(rolesFileSchema.safeParse({ schemaVersion: 1, roles: { x: { position: 'vp' } } }).success).toBe(false);
  });

  it('accepts a tiers block for a single tool in roles.yaml', () => {
    expect(rolesFileSchema.safeParse({ schemaVersion: 1, tiers: { codex: { balanced: 'gpt-5' } } }).success).toBe(true);
    expect(rolesFileSchema.safeParse({ schemaVersion: 1, tiers: { vim: { balanced: 'x' } } }).success).toBe(false);
  });

  it('accepts a team id in roles.yaml, at the top and per workspace, and refuses a path-like one', () => {
    expect(rolesFileSchema.safeParse({ schemaVersion: 1, team: 'web-squad', workspaces: { shop: { team: 'other' } } }).success).toBe(true);
    for (const id of ['../x', 'a/b', 'A', 'a\\b', 'con', '']) {
      expect(rolesFileSchema.safeParse({ schemaVersion: 1, team: id }).success, id).toBe(false);
    }
  });
});

describe('starter roles', () => {
  it('ships chief, director and specialist with their positions, and none of the older roles has one', () => {
    const { roles } = resolveRoles(registry, null);
    const positions = Object.fromEntries(roles.map((role) => [role.name, role.position]));
    expect(positions).toMatchObject({ chief: 'chief', director: 'director', specialist: 'specialist' });
    for (const name of ['advisor', 'explorer', 'planner', 'researcher', 'reviewer', 'worker']) expect(positions[name], name).toBeNull();
    const types = Object.fromEntries(roles.map((role) => [role.name, role.roleType]));
    expect(types).toMatchObject({ chief: 'planner', director: 'worker', specialist: 'worker' });
  });

  it('resolves the starter roles to the tier and effort of their position', () => {
    const { roles, issues } = resolveRoles(registry, null);
    const pick = (name: string) => roles.find((role) => role.name === name);
    expect(pick('chief')).toMatchObject({ model: 'strong', effort: 'high', readOnly: true });
    expect(pick('director')).toMatchObject({ model: 'balanced', effort: 'medium', readOnly: false });
    expect(pick('specialist')).toMatchObject({ model: 'fast', effort: 'low', readOnly: false });
    expect(issues.filter((issue) => issue.severity === 'error')).toEqual([]);
  });

  it('leaves the six older roles as they were', () => {
    const { roles } = resolveRoles(registry, null);
    const pick = (name: string) => roles.find((role) => role.name === name);
    expect(pick('worker')).toMatchObject({ model: 'balanced', effort: 'medium', position: null });
    expect(pick('planner')).toMatchObject({ model: 'strong', effort: 'high', position: null });
    expect(pick('explorer')).toMatchObject({ model: 'fast', effort: 'low', position: null });
    expect(pick('reviewer')).toMatchObject({ model: 'inherit', effort: 'inherit', position: null });
  });
});

describe('position defaults', () => {
  it('replace the defaults of the role type, and say so in sources', () => {
    const role = resolveRoles([agent('a', 'roleType: reviewer\nposition: specialist\n')], null).roles[0];
    expect(role).toMatchObject({ position: 'specialist', model: 'fast', effort: 'low', readOnly: true });
    expect(role?.sources).toMatchObject({ position: 'registry', model: 'default', effort: 'default', readOnly: 'default' });
  });

  it('exports the table the design names', () => {
    expect(POSITION_DEFAULTS).toEqual({
      chief: { model: 'strong', effort: 'high' },
      director: { model: 'balanced', effort: 'medium' },
      specialist: { model: 'fast', effort: 'low' },
    });
  });

  it('fill only the fields no layer set', () => {
    const files = [agent('a', 'position: specialist\nmodel: strong\n')];
    const registryOnly = resolveRoles(files, null).roles[0];
    expect(registryOnly).toMatchObject({ model: 'strong', effort: 'low' });
    expect(registryOnly?.sources).toMatchObject({ model: 'registry', effort: 'default' });
    const withMachine = resolveRoles(files, machine('schemaVersion: 1\nroles:\n  a: { effort: max }\n')).roles[0];
    expect(withMachine).toMatchObject({ model: 'strong', effort: 'max' });
    const withWorkspace = resolveRoles(
      files,
      machine('schemaVersion: 1\nworkspaces:\n  shop:\n    roles:\n      a: { model: balanced, effort: high }\n'),
      'shop'
    ).roles[0];
    expect(withWorkspace).toMatchObject({ model: 'balanced', effort: 'high' });
  });

  it('let an explicit inherit stand', () => {
    const role = resolveRoles([agent('a', 'position: chief\nmodel: inherit\neffort: inherit\n')], null).roles[0];
    expect(role).toMatchObject({ model: 'inherit', effort: 'inherit' });
  });

  it('do not touch a role without a position', () => {
    const role = resolveRoles([agent('a', 'roleType: worker\n')], null).roles[0];
    expect(role).toMatchObject({ position: null, model: 'balanced', effort: 'medium' });
    expect(role?.sources.position).toBeUndefined();
  });

  it('keep readOnly, tools and the advisor from the role type', () => {
    const role = resolveRoles([agent('a', 'roleType: explorer\nposition: chief\n')], null).roles[0];
    expect(role).toMatchObject({ model: 'strong', effort: 'high', readOnly: true, advisorModel: 'none' });
    expect(role?.tools).toEqual(['read', 'grep', 'glob']);
  });
});

describe('team layer in resolveRoles', () => {
  it('sits between the registry and the machine layer', () => {
    const files = [agent('a', 'model: fast\n')];
    const data = machine('schemaVersion: 1\n');
    const t = team({ a: { model: 'balanced', effort: 'high' } });
    expect(resolveRole('a', files, data, undefined, t)).toMatchObject({ model: 'balanced', effort: 'high' });
    expect(resolveRole('a', files, data, undefined, t)?.sources).toMatchObject({ model: 'team', effort: 'team' });
    const personal = machine('schemaVersion: 1\nroles:\n  a: { model: strong }\n');
    const merged = resolveRole('a', files, personal, undefined, t);
    expect(merged).toMatchObject({ model: 'strong', effort: 'high' });
    expect(merged?.sources).toMatchObject({ model: 'machine', effort: 'team' });
    const workspace = machine('schemaVersion: 1\nroles:\n  a: { model: strong }\nworkspaces:\n  shop:\n    roles:\n      a: { model: fast }\n');
    expect(resolveRole('a', files, workspace, 'shop', t)).toMatchObject({ model: 'fast', effort: 'high' });
  });

  it('never takes away a personal read-only or model choice', () => {
    const files = [agent('a', 'roleType: worker\n')];
    const personal = machine('schemaVersion: 1\nroles:\n  a: { readOnly: true, model: fast }\n');
    const t = team({ a: { readOnly: false, model: 'strong' } });
    expect(resolveRole('a', files, personal, undefined, t)).toMatchObject({ readOnly: true, model: 'fast' });
    expect(resolveRole('a', files, null, undefined, t)).toMatchObject({ readOnly: false, model: 'strong' });
  });

  it('gives a team position to a registry role, and the position defaults follow it', () => {
    const files = [agent('reviewer-x', 'roleType: reviewer\n')];
    const role = resolveRole('reviewer-x', files, null, undefined, team({ 'reviewer-x': { position: 'specialist' } }));
    expect(role).toMatchObject({ position: 'specialist', model: 'fast', effort: 'low', readOnly: true });
    expect(role?.sources.position).toBe('team');
  });

  it('lets a team define a role of its own, with a description and a prompt', () => {
    const t = team({ 'ui-specialist': { position: 'specialist', roleType: 'worker', description: 'Builds UI', prompt: 'Build the UI.\n' } });
    const result = resolveRoles([], null, undefined, t);
    expect(result.issues).toEqual([]);
    expect(result.roles[0]).toMatchObject({ name: 'ui-specialist', position: 'specialist', model: 'fast', body: 'Build the UI.\n' });
  });

  it('reports a team role without a description against the team file', () => {
    const result = resolveRoles([], null, undefined, team({ ghost: { position: 'specialist' } }));
    expect(result.roles).toEqual([]);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ file: 'teams/web-squad.yaml', severity: 'error' });
    expect(result.issues[0]?.message).toContain('role ghost has no description');
  });

  it('lets the machine layer complete a team role that has no description', () => {
    const data = machine('schemaVersion: 1\nroles:\n  ghost: { description: Mine }\n');
    const result = resolveRoles([], data, undefined, team({ ghost: { position: 'specialist' } }));
    expect(result.issues).toEqual([]);
    expect(result.roles[0]).toMatchObject({ name: 'ghost', description: 'Mine', position: 'specialist' });
  });

  it('can switch a registry role off', () => {
    const role = resolveRole('worker', registry, null, undefined, team({ worker: { enabled: false } }));
    expect(role?.enabled).toBe(false);
  });

  it('is the same as no team when the team is null or has no roles', () => {
    const without = resolveRoles(registry, null);
    expect(resolveRoles(registry, null, undefined, null)).toEqual(without);
    expect(resolveRoles(registry, null, undefined, team(undefined))).toEqual(without);
  });

  it('refuses a team role whose own fields conflict, like any layer', () => {
    const result = resolveRoles([agent('a')], null, undefined, team({ a: { readOnly: true, tools: ['read', 'edit'] } }));
    expect(result.roles).toEqual([]);
    expect(result.issues.some((issue) => issue.severity === 'error' && issue.message.includes('readOnly: true cannot list edit or write'))).toBe(true);
  });

  it('ignores a __proto__ role key as it does for the other layers', () => {
    const t = JSON.parse('{"schemaVersion":1,"id":"x","roles":{"__proto__":{"description":"d"}}}') as TeamFile;
    expect(() => resolveRoles(registry, null, undefined, t)).not.toThrow();
  });
});

describe('team tiers', () => {
  it('sit between the built-in tiers and the machine tiers', () => {
    const tiers = mergeTiers({ codex: { strong: 'mine' } }, { codex: { fast: 'team-fast', strong: 'team-strong' }, 'claude-code': { fast: 'team-haiku' } });
    expect(tiers.codex).toEqual({ fast: 'team-fast', strong: 'mine' });
    expect(tiers['claude-code']).toEqual({ fast: 'team-haiku', balanced: 'sonnet', strong: 'opus' });
    expect(tiers.kiro?.strong).toBe('claude-opus-5.5');
  });

  it('are the old result when there is no team', () => {
    expect(mergeTiers({ codex: { fast: 'x' } })).toEqual(mergeTiers({ codex: { fast: 'x' } }, undefined));
    expect(mergeTiers().cursor).toBeUndefined();
  });
});

describe('team file schema', () => {
  it('accepts the example of the design', () => {
    const parsed = parseTeamText(TEAM_YAML, 'x');
    expect('data' in parsed).toBe(true);
    if ('data' in parsed) {
      expect(parsed.data.id).toBe('web-squad');
      expect(parsed.data.roles?.['ui-specialist']?.prompt).toBe('Build the UI.');
      expect(parsed.data.limits?.maxLive).toBe(2);
    }
  });

  it('needs schemaVersion 1 and an id', () => {
    expect(teamFileSchema.safeParse({ id: 'a' }).success).toBe(false);
    expect(teamFileSchema.safeParse({ schemaVersion: 2, id: 'a' }).success).toBe(false);
    expect(teamFileSchema.safeParse({ schemaVersion: 1 }).success).toBe(false);
    expect(teamFileSchema.safeParse({ schemaVersion: 1, id: 'a' }).success).toBe(true);
  });

  it('refuses ids that are not kebab-case, are too long or are Windows device names', () => {
    for (const id of ['Web', 'web squad', '../web', 'web/squad', 'web\\squad', 'con', 'nul.yaml', 'a'.repeat(65), '']) {
      expect(teamFileSchema.safeParse({ schemaVersion: 1, id }).success, id).toBe(false);
    }
  });

  it('is data only: hooks, MCP servers, rules and scripts are unknown keys', () => {
    for (const key of ['hooks', 'mcpServers', 'rules', 'scripts', 'env', 'command']) {
      expect(teamFileSchema.safeParse({ schemaVersion: 1, id: 'a', [key]: {} }).success, key).toBe(false);
    }
    expect(teamFileSchema.safeParse({ schemaVersion: 1, id: 'a', roles: { x: { description: 'd', command: 'rm' } } }).success).toBe(false);
  });

  it('may lower the live children and never raise them', () => {
    const parse = (maxLive: unknown) => teamFileSchema.safeParse({ schemaVersion: 1, id: 'a', limits: { maxLive } }).success;
    expect(TEAM_MAX_LIVE_CEILING).toBe(3);
    expect([parse(1), parse(2), parse(3)]).toEqual([true, true, true]);
    expect([parse(0), parse(4), parse(100), parse(-1), parse(1.5), parse('2'), parse(null)]).toEqual([false, false, false, false, false, false, false]);
    expect(teamFileSchema.safeParse({ schemaVersion: 1, id: 'a', limits: { maxDepth: 5 } }).success).toBe(false);
  });

  it('checks the watchdog bounds', () => {
    const parse = (stuckMinutes: unknown) => teamFileSchema.safeParse({ schemaVersion: 1, id: 'a', watchdog: { stuckMinutes } }).success;
    expect([parse(2), parse(15), parse(120)]).toEqual([true, true, true]);
    expect([parse(1), parse(0), parse(121), parse(10.5), parse('15')]).toEqual([false, false, false, false, false]);
  });

  it('checks roles like roles.yaml does', () => {
    const parse = (role: unknown) => teamFileSchema.safeParse({ schemaVersion: 1, id: 'a', roles: { x: role } }).success;
    expect(parse({ position: 'specialist', model: 'fast' })).toBe(true);
    expect(parse({ position: 'intern' })).toBe(false);
    expect(parse({ model: 'a b' })).toBe(false);
    expect(parse({ readOnly: true, tools: ['edit'] })).toBe(false);
    expect(parse({ prompt: 'x'.repeat(20_001) })).toBe(false);
    expect(teamFileSchema.safeParse({ schemaVersion: 1, id: 'a', roles: { 'Bad Id': {} } }).success).toBe(false);
  });

  it('checks tiers like roles.yaml does', () => {
    const parse = (tiers: unknown) => teamFileSchema.safeParse({ schemaVersion: 1, id: 'a', tiers }).success;
    expect(parse({ codex: { fast: 'gpt-5-mini' } })).toBe(true);
    expect(parse({ vim: { fast: 'x' } })).toBe(false);
    expect(parse({ codex: { fast: 'a;rm' } })).toBe(false);
    expect(parse({ codex: { turbo: 'x' } })).toBe(false);
  });
});

describe('team files on disk', () => {
  it('lives in <ACC_HOME>/teams and refuses an id that could leave the folder', () => {
    expect(teamsDir()).toBe(path.join(home, 'teams'));
    expect(teamFilePath('web-squad')).toBe(path.join(home, 'teams', 'web-squad.yaml'));
    for (const id of ['../roles', 'a/b', 'a\\b', '..', 'A', '', 'con']) expect(() => teamFilePath(id), id).toThrow(/not a team id/);
  });

  it('parses a team text with CRLF line endings the same as with LF', () => {
    const lf = parseTeamText(TEAM_YAML, 'x');
    const crlf = parseTeamText(TEAM_YAML.replace(/\n/g, '\r\n'), 'x');
    expect(crlf).toEqual(lf);
  });

  it('reports invalid YAML, an empty file, a schema error and an oversized text without throwing', () => {
    expect(parseTeamText('a: [', 'f')).toMatchObject({ error: expect.stringContaining('f:') });
    expect(parseTeamText('', 'f')).toMatchObject({ error: 'f: empty file' });
    expect(parseTeamText('schemaVersion: 1\nid: a\nhooks: {}\n', 'f')).toMatchObject({ error: expect.stringContaining('f:') });
    expect(parseTeamText(`schemaVersion: 1\nid: a\ntitle: ${'x'.repeat(MAX_TEAM_FILE_BYTES)}\n`, 'f')).toMatchObject({
      error: expect.stringContaining('larger than'),
    });
  });

  it('installs a valid file with LF endings, once, and says when nothing changed', () => {
    const first = installTeamText(TEAM_YAML.replace(/\n/g, '\r\n'));
    expect(first).toMatchObject({ id: 'web-squad', changed: true, file: path.join(home, 'teams', 'web-squad.yaml') });
    expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
    const written = readFileSync(first.file, 'utf8');
    expect(written).toBe(TEAM_YAML);
    expect(written).not.toContain('\r');
    expect(installTeamText(TEAM_YAML)).toMatchObject({ changed: false, sha256: first.sha256 });
    expect(installTeamText(TEAM_YAML.replace('Web squad', 'Web team'))).toMatchObject({ changed: true });
  });

  it('writes nothing for a dry run or an invalid file', () => {
    expect(installTeamText(TEAM_YAML, { dryRun: true }).changed).toBe(true);
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
    expect(() => installTeamText('schemaVersion: 1\nid: ../evil\n')).toThrow();
    expect(() => installTeamText('schemaVersion: 1\nid: a\nlimits: { maxLive: 9 }\n')).toThrow(/maxLive/);
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
  });

  it('loads a team by id and refuses a file whose id differs from its name', () => {
    installTeamText(TEAM_YAML);
    expect(loadTeam('web-squad').data?.title).toBe('Web squad');
    expect(loadTeam('missing')).toMatchObject({ data: null, error: expect.stringContaining('no such file') });
    mkdirSync(path.join(home, 'teams'), { recursive: true });
    writeFileSync(path.join(home, 'teams', 'other.yaml'), TEAM_YAML);
    expect(loadTeam('other')).toMatchObject({ data: null, error: expect.stringContaining('does not match') });
  });

  it('lists the files sorted by name, with the broken ones and their error', () => {
    expect(listTeams()).toEqual([]);
    installTeamText(TEAM_YAML);
    installTeamText('schemaVersion: 1\nid: alpha\n');
    writeFileSync(path.join(home, 'teams', 'broken.yaml'), 'schemaVersion: 7\nid: broken\n');
    writeFileSync(path.join(home, 'teams', 'notes.txt'), 'ignored');
    const listed = listTeams();
    expect(listed.map((item) => path.basename(item.file))).toEqual(['alpha.yaml', 'broken.yaml', 'web-squad.yaml']);
    expect(listed.map((item) => item.data !== null)).toEqual([true, false, true]);
    expect(listed[1]?.error).toContain('schemaVersion');
    expect(readdirSync(path.join(home, 'teams')).sort()).toEqual(['alpha.yaml', 'broken.yaml', 'notes.txt', 'web-squad.yaml']);
  });

  it('reads a file by path', () => {
    const file = path.join(home, 'my team.yaml');
    writeFileSync(file, TEAM_YAML);
    expect(loadTeamFile(file).data?.id).toBe('web-squad');
    expect(loadTeamFile(path.join(home, 'nope.yaml')).error).toContain('no such file');
  });
});

describe('the team in use', () => {
  it('is the workspace team, else the machine team, else none', () => {
    const data = machine('schemaVersion: 1\nteam: web-squad\nworkspaces:\n  shop:\n    team: shop-team\n  plain: {}\n');
    expect(activeTeamId(data, 'shop')).toBe('shop-team');
    expect(activeTeamId(data, 'plain')).toBe('web-squad');
    expect(activeTeamId(data, 'unknown')).toBe('web-squad');
    expect(activeTeamId(data)).toBe('web-squad');
    expect(activeTeamId(null, 'shop')).toBeNull();
    expect(activeTeamId(machine('schemaVersion: 1\n'))).toBeNull();
    expect(activeTeamId(data, '__proto__')).toBe('web-squad');
  });

  it('is set and cleared in roles.yaml, for the machine or one workspace, and keeps the rest of the file', () => {
    writeFileSync(path.join(home, 'roles.yaml'), '# mine\nschemaVersion: 1\nroles:\n  worker: { model: fast }\n');
    expect(setActiveTeam('web-squad').changed).toBe(true);
    expect(setActiveTeam('web-squad').changed).toBe(false);
    expect(setActiveTeam('shop-team', { workspaceId: 'shop' }).changed).toBe(true);
    const text = readFileSync(path.join(home, 'roles.yaml'), 'utf8');
    expect(text).toContain('# mine');
    expect(text).not.toContain('\r');
    const data = loadRoleOverrides().data;
    expect(data?.team).toBe('web-squad');
    expect(data?.workspaces?.shop?.team).toBe('shop-team');
    expect(data?.roles?.worker?.model).toBe('fast');
    setActiveTeam(null, { workspaceId: 'shop' });
    expect(loadRoleOverrides().data?.workspaces).toBeUndefined();
    setActiveTeam(null);
    expect(loadRoleOverrides().data?.team).toBeUndefined();
    expect(setActiveTeam(null).changed).toBe(false);
  });

  it('creates roles.yaml when there is none, and refuses a team id that is not an id', () => {
    expect(existsSync(path.join(home, 'roles.yaml'))).toBe(false);
    setActiveTeam('web-squad');
    expect(loadRoleOverrides().data?.team).toBe('web-squad');
    expect(() => setActiveTeam('../x')).toThrow();
    expect(loadRoleOverrides().data?.team).toBe('web-squad');
  });

  it('is loaded with its file, or reported when the file is missing or invalid', () => {
    expect(loadActiveTeam(null, undefined)).toEqual({ id: null, team: null });
    const data = machine('schemaVersion: 1\nteam: web-squad\n');
    const missing = loadActiveTeam(data, undefined);
    expect(missing).toMatchObject({ id: 'web-squad', team: null });
    expect(missing.error).toContain('no such file');
    installTeamText(TEAM_YAML);
    expect(loadActiveTeam(data, undefined)).toMatchObject({ id: 'web-squad', team: { id: 'web-squad' } });
    writeFileSync(path.join(home, 'teams', 'web-squad.yaml'), 'schemaVersion: 1\nid: web-squad\nhooks: {}\n');
    const broken = loadActiveTeam(data, 'any');
    expect(broken.team).toBeNull();
    expect(broken.error).toContain('hooks');
  });

  it('drives resolveRoles end to end with the example team', () => {
    installTeamText(TEAM_YAML);
    const data = machine('schemaVersion: 1\nteam: web-squad\nroles:\n  director: { effort: high }\n');
    const active = loadActiveTeam(data, undefined);
    const roles = resolveRoles(registry, data, undefined, active.team).roles;
    const pick = (name: string) => roles.find((role) => role.name === name);
    expect(pick('director')).toMatchObject({ position: 'director', model: 'balanced', effort: 'high' });
    expect(pick('director')?.sources).toMatchObject({ model: 'team', effort: 'machine' });
    expect(pick('ui-specialist')).toMatchObject({ position: 'specialist', model: 'fast', effort: 'low', body: 'Build the UI.' });
    expect(pick('chief')).toMatchObject({ model: 'strong', effort: 'high' });
    const tiers = mergeTiers(data?.tiers, active.team?.tiers);
    expect(tiers.codex).toEqual({ fast: 'gpt-5-mini', balanced: 'gpt-5', strong: 'gpt-5-pro' });
  });
});
