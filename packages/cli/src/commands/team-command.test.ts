import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadRoleOverrides, rolesFilePath, teamsDir } from '@acc/core';
import { agentCommand } from './agent-command.js';
import { initAcc } from './engine.js';
import { diffRoles, teamCommand, type TeamOptions } from './team-command.js';
import { run } from '../index.js';

const previousHome = process.env.ACC_HOME;
const repoRoot = process.cwd();
let accRoot: string;
let home: string;
let repo: string;

const TEAM_YAML = `schemaVersion: 1
id: web-squad
title: Web squad
roles:
  chief: { position: chief }
  director: { position: director, model: balanced }
  ui-specialist: { position: specialist, roleType: worker, description: Builds UI, prompt: "Build the UI.\\nKeep it small." }
  reviewer-s: { position: specialist, roleType: reviewer, description: Reviews a step, model: balanced }
tiers:
  codex: { fast: gpt-5-mini, balanced: gpt-5, strong: gpt-5-pro }
limits: { maxLive: 2 }
watchdog: { stuckMinutes: 15 }
`;

beforeAll(() => {
  accRoot = mkdtempSync(path.join(tmpdir(), 'acc-teamcmd-root-'));
  cpSync(path.join(repoRoot, 'registry'), path.join(accRoot, 'registry'), { recursive: true });
  const config = readFileSync(path.join(repoRoot, 'acc.config.yaml'), 'utf8').replace(
    'id: claude-code, use: builtin:claude-code, enabled: false',
    'id: claude-code, use: builtin:claude-code, enabled: true'
  );
  writeFileSync(path.join(accRoot, 'acc.config.yaml'), config);
});
afterAll(() => rmSync(accRoot, { recursive: true, force: true }));

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-teamcmd-home-'));
  repo = mkdtempSync(path.join(tmpdir(), 'acc-teamcmd-repo-'));
  process.env.ACC_HOME = home;
  process.env.ACC_ROOT = accRoot;
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(repoRoot);
  // Every write of these tests goes to the temp ACC_HOME, never to ~/.acc.
  expect(rolesFilePath().startsWith(home)).toBe(true);
});
afterEach(() => {
  delete process.env.ACC_ROOT;
  if (previousHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

const teamFile = (text = TEAM_YAML, name = 'team.yaml'): string => {
  const file = path.join(repo, name);
  writeFileSync(file, text);
  return file;
};
const noWrite: TeamOptions = { write: () => undefined };
const cmd = (args: string[], options: TeamOptions = {}) => teamCommand(args, { cwd: repo, ...options });

describe('acc team list', () => {
  it('says there is no team file yet', async () => {
    const out = await cmd(['list']);
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('No team files in');
    expect(out.stdout).toContain(path.join(home, 'teams'));
    expect(JSON.parse((await cmd(['list', '--json'])).stdout)).toEqual({ dir: path.join(home, 'teams'), teams: [] });
  });

  it('lists each file with its title, roles and where it is in use', async () => {
    await cmd(['use', teamFile(), '--yes']);
    await cmd(['use', 'web-squad', '--workspace', 'shop', '--yes']);
    const out = await cmd(['list']);
    const lines = out.stdout.trimEnd().split('\n');
    expect(lines[0]).toMatch(/^ID\s+TITLE\s+ROLES\s+IN USE$/);
    expect(lines[1]).toMatch(/^web-squad\s+Web squad\s+4\s+machine, ws:shop$/);
    const json = JSON.parse((await cmd(['list', '--json'])).stdout) as { teams: { id: string; usedBy: string[]; sha256: string }[] };
    expect(json.teams[0]).toMatchObject({ id: 'web-squad', usedBy: ['machine', 'ws:shop'] });
    expect(json.teams[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('lists a broken file as invalid and exits with 1', async () => {
    mkdirSync(teamsDir(), { recursive: true });
    writeFileSync(path.join(teamsDir(), 'bad.yaml'), 'schemaVersion: 1\nid: bad\nlimits: { maxLive: 9 }\n');
    const out = await cmd(['list']);
    expect(out.code).toBe(1);
    expect(out.stdout).toMatch(/bad\s+invalid/);
    expect(out.stderr).toContain('maxLive');
  });
});

describe('acc team use', () => {
  it('shows the roles, the changes and the prompts, then applies with --yes', async () => {
    const out = await cmd(['use', teamFile(), '--yes']);
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('Team web-squad (Web squad)');
    expect(out.stdout).toMatch(/sha256: [0-9a-f]{64}/);
    expect(out.stdout).toMatch(/ROLE\s+POSITION\s+MODEL\s+EFFORT\s+READ-ONLY\s+CLAUDE-CODE\s+KIRO\s+CODEX\s+CURSOR/);
    expect(out.stdout).toMatch(/chief\s+chief\s+strong\s+high\s+true\s+opus\s+claude-opus-5\.5\s+gpt-5-pro\s+inherit/);
    expect(out.stdout).toMatch(/ui-specialist\s+specialist\s+fast\s+low\s+false\s+haiku\s+claude-haiku-5\.5\s+gpt-5-mini/);
    expect(out.stdout).toContain('+ ui-specialist: specialist fast/low');
    expect(out.stdout).toContain('+ reviewer-s: specialist balanced/low read-only');
    expect(out.stdout).toContain('limits: at most 2 live children per session');
    expect(out.stdout).toContain('watchdog: stuck after 15 minutes');
    expect(out.stdout).toContain('--- ui-specialist ---');
    expect(out.stdout).toContain('  Build the UI.\n  Keep it small.');
    expect(out.stdout).toContain(`saved ${path.join(home, 'teams', 'web-squad.yaml')}`);
    expect(out.stdout).toContain('using team web-squad for this machine');
    expect(readFileSync(path.join(home, 'teams', 'web-squad.yaml'), 'utf8')).toBe(TEAM_YAML);
    expect(loadRoleOverrides().data?.team).toBe('web-squad');
  });

  it('warns for the tools that have no model for a tier, once per role and tool', async () => {
    const out = await cmd(['use', teamFile('schemaVersion: 1\nid: bare\n'), '--yes']);
    expect(out.code).toBe(0);
    expect(out.stderr).toMatch(/warning chief on codex: no Codex model for tier strong/);
    expect(out.stderr).toMatch(/warning specialist on cursor: no Cursor model for tier fast/);
    expect(out.stderr).not.toContain('on claude-code');
    const lines = out.stderr.trimEnd().split('\n');
    expect(new Set(lines).size).toBe(lines.length);
  });

  it('writes nothing with --dry-run', async () => {
    const out = await cmd(['use', teamFile(), '--dry-run']);
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('dry-run: nothing written');
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
    expect(existsSync(rolesFilePath())).toBe(false);
  });

  it('asks first, prints the preview before the question and applies on yes', async () => {
    const questions: string[] = [];
    const printed: string[] = [];
    const out = await cmd(['use', teamFile()], {
      write: (text) => printed.push(text),
      confirm: async (question) => {
        questions.push(question);
        expect(printed.join('')).toContain('Team web-squad');
        return true;
      },
    });
    expect(out.code).toBe(0);
    expect(questions).toEqual(['Use team web-squad for this machine?']);
    expect(out.stdout).not.toContain('ROLE');
    expect(loadRoleOverrides().data?.team).toBe('web-squad');
  });

  it('applies nothing when the answer is no', async () => {
    const out = await cmd(['use', teamFile()], { ...noWrite, confirm: async () => false });
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('Not applied');
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
    expect(existsSync(rolesFilePath())).toBe(false);
  });

  it('applies nothing without --yes when there is no terminal to ask on', async () => {
    const out = await cmd(['use', teamFile()], noWrite);
    expect(out.code).toBe(1);
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
  });

  it('uses a team for one workspace only', async () => {
    const out = await cmd(['use', teamFile(), '--workspace', 'shop', '--yes']);
    expect(out.stdout).toContain('scope: workspace shop');
    expect(out.stdout).toContain('using team web-squad for workspace shop');
    const data = loadRoleOverrides().data;
    expect(data?.team).toBeUndefined();
    expect(data?.workspaces?.shop?.team).toBe('web-squad');
    expect((await cmd(['show', '--workspace', 'shop'])).stdout).toContain('Team web-squad (Web squad) for workspace shop');
    expect((await cmd(['show'])).stdout).toContain('No team in use');
  });

  it('is idempotent: a second run saves nothing new', async () => {
    const file = teamFile();
    await cmd(['use', file, '--yes']);
    const again = await cmd(['use', file, '--yes']);
    expect(again.stdout).toContain(`unchanged ${path.join(home, 'teams', 'web-squad.yaml')}`);
    expect(again.stdout).toContain('already using team web-squad');
    expect(again.stdout).toContain('No change to your roles.');
  });

  it('reads a file with CRLF endings and saves it with LF', async () => {
    await cmd(['use', teamFile(TEAM_YAML.replace(/\n/g, '\r\n')), '--yes']);
    const saved = readFileSync(path.join(home, 'teams', 'web-squad.yaml'), 'utf8');
    expect(saved).toBe(TEAM_YAML);
  });

  it('takes a team by id from <ACC_HOME>/teams', async () => {
    mkdirSync(teamsDir(), { recursive: true });
    writeFileSync(path.join(teamsDir(), 'web-squad.yaml'), TEAM_YAML);
    const out = await cmd(['use', 'web-squad', '--yes']);
    expect(out.code).toBe(0);
    expect(out.stdout).toContain(`source: ${path.join(home, 'teams', 'web-squad.yaml')}`);
    expect(loadRoleOverrides().data?.team).toBe('web-squad');
  });

  it('reports an unknown id, a missing file and something that is neither', async () => {
    expect((await cmd(['use', 'nope', '--yes'])).stderr).toContain(`No team nope in ${path.join(home, 'teams')}`);
    const missing = await cmd(['use', path.join('.', 'missing.yaml'), '--yes']);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('No such file');
    expect((await cmd(['use', 'Not An Id', '--yes'])).stderr).toContain('Not a team id, file or URL');
    expect((await cmd(['use', '--yes'])).stderr).toContain('needs a team id');
  });

  it('refuses an invalid team file and writes nothing', async () => {
    for (const text of [
      'schemaVersion: 1\nid: bad\nhooks: {}\n',
      'schemaVersion: 1\nid: bad\nlimits: { maxLive: 4 }\n',
      'schemaVersion: 1\nid: ../bad\n',
      'a: [',
      '',
    ]) {
      const out = await cmd(['use', teamFile(text), '--yes']);
      expect(out.code, text).toBe(1);
      expect(out.stdout).toBe('');
    }
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
    expect(existsSync(rolesFilePath())).toBe(false);
  });

  it('refuses a team whose roles do not resolve', async () => {
    const out = await cmd(['use', teamFile('schemaVersion: 1\nid: ghost\nroles:\n  ghost: { position: specialist }\n'), '--yes']);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('does not resolve to valid roles');
    expect(out.stderr).toContain('role ghost has no description');
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
  });

  it('does not blame the team for an error that is already in your own roles', async () => {
    writeFileSync(rolesFilePath(), 'schemaVersion: 1\nroles:\n  orphan: { model: fast }\n');
    const out = await cmd(['use', teamFile(), '--yes']);
    expect(out.code).toBe(0);
    expect(loadRoleOverrides().data?.team).toBe('web-squad');
  });

  it('refuses a file over 256 KB', async () => {
    const out = await cmd(['use', teamFile(`schemaVersion: 1\nid: big\ntitle: x\n# ${'x'.repeat(300_000)}\n`), '--yes']);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('larger than 256 KB');
  });

  it('stops when roles.yaml is invalid and leaves it as it was', async () => {
    writeFileSync(rolesFilePath(), 'schemaVersion: 1\nroles:\n  worker: { model: "a b" }\n');
    const before = readFileSync(rolesFilePath(), 'utf8');
    const out = await cmd(['use', teamFile(), '--yes']);
    expect(out.code).toBe(1);
    expect(readFileSync(rolesFilePath(), 'utf8')).toBe(before);
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
  });

  it('keeps comments and roles of an existing roles.yaml', async () => {
    writeFileSync(rolesFilePath(), '# my roles\nschemaVersion: 1\nroles:\n  worker: { model: fast }\n');
    await cmd(['use', teamFile(), '--yes']);
    const text = readFileSync(rolesFilePath(), 'utf8');
    expect(text).toContain('# my roles');
    expect(text).toContain('team: web-squad');
    expect(loadRoleOverrides().data?.roles?.worker?.model).toBe('fast');
  });

  it('shows a personal choice winning over the team in the changes', async () => {
    writeFileSync(rolesFilePath(), 'schemaVersion: 1\nroles:\n  director: { model: fast }\n');
    await cmd(['use', teamFile(), '--yes']);
    const show = JSON.parse((await cmd(['show', '--json'])).stdout) as { roles: { name: string; model: string; sources: Record<string, string> }[] };
    const director = show.roles.find((role) => role.name === 'director');
    expect(director).toMatchObject({ model: 'fast' });
    expect(director?.sources).toMatchObject({ model: 'machine', position: 'team' });
  });
});

describe('acc team use with a URL', () => {
  const respond =
    (body: string, init: ResponseInit = {}) =>
    async () =>
      new Response(body, { status: 200, ...init });

  it('fetches a team over HTTPS', async () => {
    const urls: string[] = [];
    const out = await cmd(['use', 'https://example.com/teams/web-squad.yaml', '--yes'], {
      fetcher: async (url) => {
        urls.push(url);
        return new Response(TEAM_YAML, { status: 200 });
      },
    });
    expect(out.code).toBe(0);
    expect(urls).toEqual(['https://example.com/teams/web-squad.yaml']);
    expect(out.stdout).toContain('source: https://example.com/teams/web-squad.yaml');
    expect(readFileSync(path.join(home, 'teams', 'web-squad.yaml'), 'utf8')).toBe(TEAM_YAML);
  });

  it('refuses plain HTTP except to this machine', async () => {
    const refused = await cmd(['use', 'http://example.com/team.yaml', '--yes'], { fetcher: respond(TEAM_YAML) });
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('Only HTTPS links are allowed');
    const local = await cmd(['use', 'http://127.0.0.1:9/team.yaml', '--dry-run'], { fetcher: respond(TEAM_YAML) });
    expect(local.code).toBe(0);
    for (const url of ['ftp://example.com/team.yaml', 'file:///etc/passwd']) {
      const out = await cmd(['use', url, '--yes'], { fetcher: respond(TEAM_YAML) });
      expect(out.code, url).toBe(1);
    }
  });

  it('reports an HTTP error and a body over the limit', async () => {
    const notFound = await cmd(['use', 'https://example.com/x.yaml', '--yes'], { fetcher: async () => new Response('no', { status: 404 }) });
    expect(notFound.stderr).toContain('HTTP 404');
    const big = await cmd(['use', 'https://example.com/x.yaml', '--yes'], { fetcher: respond('x'.repeat(300_000)) });
    expect(big.code).toBe(1);
    expect(big.stderr).toContain('larger than 256 KB');
    const declared = await cmd(['use', 'https://example.com/x.yaml', '--yes'], {
      fetcher: async () => new Response('x', { status: 200, headers: { 'content-length': '999999' } }),
    });
    expect(declared.stderr).toContain('larger than 256 KB');
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
  });

  it('reports a network failure and refuses an invalid body', async () => {
    const down = await cmd(['use', 'https://example.com/x.yaml', '--yes'], {
      fetcher: async () => {
        throw new Error('getaddrinfo ENOTFOUND');
      },
    });
    expect(down.code).toBe(1);
    expect(down.stderr).toContain('ENOTFOUND');
    const html = await cmd(['use', 'https://example.com/x.yaml', '--yes'], { fetcher: respond('<html>login</html>') });
    expect(html.code).toBe(1);
    expect(existsSync(path.join(home, 'teams'))).toBe(false);
  });
});

describe('acc team show', () => {
  it('says so when no team is in use', async () => {
    const out = await cmd(['show']);
    expect(out).toMatchObject({ code: 0, stderr: '' });
    expect(out.stdout).toBe('No team in use. Run acc team use <id|file|url>.\n');
    expect(JSON.parse((await cmd(['show', '--json'])).stdout)).toEqual({ team: null });
  });

  it('prints the roles of the team, positions first', async () => {
    await cmd(['use', teamFile(), '--yes']);
    const out = await cmd(['show']);
    expect(out.code).toBe(0);
    const lines = out.stdout.split('\n');
    expect(lines[0]).toBe('Team web-squad (Web squad) for this machine');
    const names = lines.filter((line) => /^\S+\s+(chief|director|specialist)\s/.test(line)).map((line) => line.split(/\s+/)[0]);
    expect(names.indexOf('chief')).toBeLessThan(names.indexOf('director'));
    expect(names.indexOf('director')).toBeLessThan(names.indexOf('specialist'));
    expect(names).toEqual(expect.arrayContaining(['chief', 'director', 'specialist', 'reviewer-s', 'ui-specialist']));
    expect(names).not.toContain('worker');
    expect(names).not.toContain('planner');
    expect(out.stdout).toContain('limits: at most 2 live children per session');
  });

  it('prints JSON with the layer of each field', async () => {
    await cmd(['use', teamFile(), '--yes']);
    const body = JSON.parse((await cmd(['show', '--json'])).stdout) as {
      team: { id: string; limits: { maxLive: number }; watchdog: { stuckMinutes: number }; scope: string };
      roles: {
        name: string;
        position: string;
        model: string;
        effort: string;
        readOnly: boolean;
        sources: Record<string, string>;
        tools: Record<string, string | null>;
      }[];
      warnings: string[];
    };
    expect(body.team).toMatchObject({ id: 'web-squad', scope: 'machine', limits: { maxLive: 2 }, watchdog: { stuckMinutes: 15 } });
    const reviewer = body.roles.find((role) => role.name === 'reviewer-s');
    expect(reviewer).toMatchObject({ position: 'specialist', model: 'balanced', effort: 'low', readOnly: true });
    expect(reviewer?.sources).toMatchObject({ model: 'team', position: 'team' });
    expect(reviewer?.tools).toEqual({ 'claude-code': 'sonnet', kiro: 'claude-sonnet-5.5', codex: 'gpt-5', cursor: null });
    expect(body.warnings.some((warning) => warning.includes('reviewer-s on cursor'))).toBe(true);
  });

  it('filters by tool and refuses an unknown one', async () => {
    await cmd(['use', teamFile(), '--yes']);
    const out = await cmd(['show', '--tool', 'codex']);
    expect(out.stdout).toMatch(/ROLE\s+POSITION\s+MODEL\s+EFFORT\s+READ-ONLY\s+CODEX\n/);
    expect(out.stdout).not.toContain('KIRO');
    expect((await cmd(['show', '--tool', 'vim'])).stderr).toContain('Unknown tool vim');
  });

  it('reports a team that is named but gone, and exits with 1', async () => {
    await cmd(['use', teamFile(), '--yes']);
    rmSync(path.join(home, 'teams', 'web-squad.yaml'));
    const out = await cmd(['show']);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('team web-squad is not applied');
    const json = await cmd(['show', '--json']);
    expect(json.code).toBe(1);
  });

  it('stops when roles.yaml is invalid', async () => {
    writeFileSync(rolesFilePath(), 'schemaVersion: 9\n');
    const out = await cmd(['show']);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('roles.yaml');
  });
});

describe('acc agent with a team in use', () => {
  it('lists the position and marks what the team set', async () => {
    await cmd(['use', teamFile(), '--yes']);
    const out = await agentCommand(['list'], { cwd: repo });
    const lines = out.stdout.trimEnd().split('\n');
    expect(lines[0]).toMatch(/^NAME\s+TYPE\s+POSITION\s+MODEL/);
    expect(lines.find((line) => line.startsWith('director'))).toMatch(/^director\s+worker\s+director \[team\]\s+balanced \[team\]\s+medium\s/);
    expect(lines.find((line) => line.startsWith('ui-specialist'))).toMatch(/^ui-specialist\s+worker\s+specialist \[team\]\s+fast\s+low\s/);
    expect(lines.find((line) => line.startsWith('worker'))).toMatch(/^worker\s+worker\s+-\s+balanced\s+medium\s/);
    expect(out.stderr).not.toContain('team');
  });

  it('shows the position and the layer of each field', async () => {
    await cmd(['use', teamFile(), '--yes']);
    const out = await agentCommand(['show', 'director'], { cwd: repo });
    expect(out.stdout).toContain('director (worker, director)');
    expect(out.stdout).toContain('position: director (team)');
    expect(out.stdout).toContain('model: balanced (team)');
    expect(out.stdout).toContain('effort: medium (default)');
    const plain = await agentCommand(['show', 'worker'], { cwd: repo });
    expect(plain.stdout.split('\n')[0]).toBe('worker (worker)');
    expect(plain.stdout).not.toContain('position:');
  });

  it('uses the team tiers for the launch flags, and the machine tiers over them', async () => {
    await cmd(['use', teamFile(), '--yes']);
    expect((await agentCommand(['flags', 'chief', '--tool', 'codex', '--shell', 'posix'], { cwd: repo })).stdout).toBe(
      '-m gpt-5-pro -s read-only -c \'model_reasoning_effort="high"\'\n'
    );
    writeFileSync(rolesFilePath(), `${readFileSync(rolesFilePath(), 'utf8')}tiers:\n  codex: { strong: my-own }\n`);
    expect((await agentCommand(['flags', 'chief', '--tool', 'codex', '--shell', 'posix'], { cwd: repo })).stdout).toContain('-m my-own');
  });

  it('warns about a team that is named but missing, and resolves the roles without it', async () => {
    writeFileSync(rolesFilePath(), 'schemaVersion: 1\nteam: ghost-team\n');
    const out = await agentCommand(['list'], { cwd: repo });
    expect(out.code).toBe(0);
    expect(out.stderr).toContain('warn roles.yaml: team ghost-team is not applied');
    expect(out.stdout).toContain('chief');
    expect(out.stdout).not.toContain('ui-specialist');
  });

  it('can set a field of a role that only the team defines, and still validates it', async () => {
    await cmd(['use', teamFile(), '--yes']);
    const out = await agentCommand(['set', 'ui-specialist', '--read-only'], { cwd: repo });
    expect(out).toMatchObject({ code: 0, stderr: '' });
    expect(loadRoleOverrides().data?.roles?.['ui-specialist']?.readOnly).toBe(true);
    const shown = await agentCommand(['show', 'ui-specialist'], { cwd: repo });
    expect(shown.stdout).toContain('readOnly: true (machine)');
    const bad = await agentCommand(['set', 'ui-specialist', '--model', 'a b'], { cwd: repo });
    expect(bad.code).toBe(1);
    expect((await agentCommand(['set', 'nobody', '--read-only'], { cwd: repo })).stderr).toContain('Unknown role nobody');
  });
});

describe('acc sync with a team in use', () => {
  it('writes the roles and the prompt of the team into the Claude Code agent files', async () => {
    const id = path.basename(repo);
    await cmd(['use', teamFile(), '--workspace', id, '--yes']);
    const enabled = await agentCommand(['enable', '--only', 'ui-specialist,chief'], { cwd: repo });
    expect(enabled.code).toBe(0);
    expect(enabled.stdout).toContain('(2 agent files)');
    const dir = path.join(repo, '.claude', 'agents');
    const ui = readFileSync(path.join(dir, 'ui-specialist.md'), 'utf8');
    expect(ui).toContain('model: haiku');
    expect(ui).toContain('effort: low');
    expect(ui).toContain('Build the UI.\nKeep it small.');
    expect(readFileSync(path.join(dir, 'chief.md'), 'utf8')).toContain('model: opus');
    expect(existsSync(path.join(dir, 'worker.md'))).toBe(false);
  });

  it('does not write the roles of a team that another workspace uses', async () => {
    await cmd(['use', teamFile(), '--workspace', 'some-other-workspace', '--yes']);
    const enabled = await agentCommand(['enable', '--only', 'chief'], { cwd: repo });
    expect(enabled.code).toBe(0);
    expect(readFileSync(path.join(repo, '.claude', 'agents', 'chief.md'), 'utf8')).not.toContain('Build the UI.');
    expect(await agentCommand(['enable', '--only', 'ui-specialist', '--no-sync'], { cwd: repo })).toMatchObject({ code: 1 });
  });
});

describe('diffRoles', () => {
  const base = {
    name: 'a',
    roleType: 'worker',
    position: null,
    model: 'fast',
    effort: 'low',
    readOnly: false,
    enabled: true,
    advisorModel: 'none',
    tools: [],
    body: '',
  };
  const role = (extra: Record<string, unknown> = {}) => ({ ...base, ...extra }) as unknown as Parameters<typeof diffRoles>[0][number];

  it('reports added, removed and changed roles', () => {
    expect(diffRoles([role()], [role()])).toEqual([]);
    expect(diffRoles([], [role({ position: 'specialist' })])).toEqual(['+ a: specialist fast/low']);
    expect(diffRoles([role()], [])).toEqual(['- a']);
    expect(diffRoles([role()], [role({ position: 'chief', model: 'strong', tools: ['read'], body: 'x' })])).toEqual([
      '~ a: position null -> chief; model fast -> strong; tools [] -> [read]; prompt changed',
    ]);
    expect(diffRoles([role()], [role({ readOnly: true, enabled: false })])[0]).toContain('readOnly false -> true; enabled true -> false');
  });
});

describe('acc team through the CLI entry', () => {
  it('prints the usage for an unknown subcommand and exits with 1', async () => {
    const out = await cmd(['unknown']);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('acc team list');
    expect(out.stderr).toContain('acc team use <id|file|url>');
    expect((await cmd([])).code).toBe(1);
  });

  it('runs from run(), with exit code and output', async () => {
    const writes: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    const previousExit = process.exitCode;
    process.stdout.write = ((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    const cwd = process.cwd();
    try {
      await run(['team', 'show']);
    } finally {
      process.stdout.write = original;
      process.exitCode = previousExit;
    }
    expect(process.cwd()).toBe(cwd);
    expect(writes.join('')).toContain('No team in use');
  });
});
