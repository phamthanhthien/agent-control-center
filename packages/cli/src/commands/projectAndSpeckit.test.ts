import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateRepoRules, getPrompt, getRules, getSkill, listPrompts, searchContent } from '@acc/mcp';
import { initAcc, syncRepo } from './engine.js';
import { run } from '../index.js';
import { applySwitchChanges, formatArtifactList, loadSwitchCatalog, readAllSwitches } from './switches.js';
import { speckitRepoStatus } from './speckit.js';

const previous = process.env.ACC_HOME;
const cwd = process.cwd();
let root = '';
let home = '';

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function projectRule(id: string, extra = ''): string {
  return `---\nid: ${id}\ntitle: ${id}\ndescription: ${id}\nactivation: always\n${extra}tags: []\npriority: 50\n---\nBody of ${id}.\n`;
}

const LONG_BODY = `Step one.\n${'Plan carefully and write the details down. '.repeat(60)}\nEND-OF-PLAN\n`;

/** A repo with the layout Spec Kit 1.0.14 leaves for the cursor-agent integration. */
function speckitRepo(name: string, withSpecKit = true): string {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), 'acc-ws-')), name);
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  if (!withSpecKit) return dir;
  write(
    path.join(dir, '.specify/integration.json'),
    JSON.stringify({
      version: '1.0.14',
      installed_integrations: ['cursor-agent'],
      integration_settings: { 'cursor-agent': { invoke_separator: '-' } },
      default_integration: 'cursor-agent',
    })
  );
  write(path.join(dir, '.specify/integrations/cursor-agent.manifest.json'), JSON.stringify({ files: { '.cursor/skills/speckit-plan/SKILL.md': 'h' } }));
  write(path.join(dir, '.specify/extensions/.registry'), JSON.stringify({ extensions: { bug: { registered_skills: ['speckit-bug-fix'] } } }));
  write(path.join(dir, '.cursor/skills/speckit-plan/SKILL.md'), `---\nname: "speckit-plan"\ndescription: "Plan it."\n---\n\n${LONG_BODY}`);
  write(path.join(dir, '.cursor/skills/speckit-bug-fix/SKILL.md'), '---\nname: "speckit-bug-fix"\ndescription: "Fix a bug."\n---\n\nFix it.\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], { cwd: dir, env: gitEnv() });
  return dir;
}

/** process.env without the git identity and config vars of the calling shell, so only the repo's own config counts. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key)));

async function capture(argv: string[]): Promise<{ out: string; err: string; code: number }> {
  const out: string[] = [];
  const err: string[] = [];
  const o = process.stdout.write.bind(process.stdout);
  const e = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => (out.push(String(chunk)), true)) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => (err.push(String(chunk)), true)) as typeof process.stderr.write;
  process.exitCode = 0;
  try {
    await run(argv);
  } finally {
    process.stdout.write = o;
    process.stderr.write = e;
  }
  const code = Number(process.exitCode ?? 0);
  process.exitCode = 0;
  return { out: out.join(''), err: err.join(''), code };
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'acc-root-'));
  home = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
  process.env.ACC_HOME = home;
  write(
    path.join(root, 'acc.config.yaml'),
    `schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: kiro, use: builtin:kiro, enabled: true }\nworkspaces:\n  - { id: alpha }\n  - { id: beta }\n`
  );
  write(
    path.join(root, 'registry/bootstrap/acc-bootstrap.md'),
    `---\nid: acc-bootstrap\ntitle: boot\nactivation: always\ncritical: true\nlocked: true\ntags: []\npriority: 0\n---\nCall get_rules.\n`
  );
  write(path.join(root, 'registry/rules/base/shared-rule.md'), projectRule('shared-rule'));
  write(path.join(root, 'registry/project/alpha/alpha-rule.md'), projectRule('alpha-rule'));
  write(path.join(root, 'registry/project/alpha/alpha-draft.md'), projectRule('alpha-draft', 'enabled: false\n'));
  write(path.join(root, 'registry/skills/daily-report/SKILL.md'), `---\nname: daily-report\ndescription: Daily report\n---\nWrite it.\n`);
  write(path.join(root, 'registry/mcp/servers.yaml'), `servers:\n  acc:\n    command: acc\n    args: ['mcp', 'serve']\n`);
  process.chdir(root);
  initAcc(root);
});

afterEach(() => {
  process.chdir(cwd);
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

describe('project rules in sync, MCP and the CLI', () => {
  it('renders a project rule only in its own workspace and keeps drafts off', async () => {
    const alpha = speckitRepo('alpha', false);
    const beta = speckitRepo('beta', false);
    const one = await syncRepo(alpha, { accRoot: root });
    const two = await syncRepo(beta, { accRoot: root });
    const names = (files: { path: string }[]) => files.map((file) => file.path);
    expect(names(one.files)).toContain('.kiro/steering/acc-alpha-rule.md');
    expect(names(one.files).some((file) => file.includes('alpha-draft'))).toBe(false);
    expect(names(two.files).some((file) => file.includes('alpha-rule'))).toBe(false);
    expect(names(two.files)).toContain('.kiro/steering/acc-shared-rule.md');
    // The repo switch can turn a draft on and a rule off; a global switch cannot reach a project rule.
    await applySwitchChanges(
      [
        { kind: 'rule', id: 'alpha-draft', workspaceId: 'alpha', state: 'on' },
        { kind: 'rule', id: 'alpha-rule', workspaceId: 'alpha', state: 'off' },
      ],
      { source: 'cli', sync: false }
    );
    const again = (await syncRepo(alpha, { accRoot: root })).files;
    expect(again).toContainEqual(expect.objectContaining({ path: '.kiro/steering/acc-alpha-draft.md', status: 'managed' }));
    expect(again).toContainEqual(expect.objectContaining({ path: '.kiro/steering/acc-alpha-rule.md', status: 'remove' }));
    expect(existsSync(path.join(alpha, '.kiro/steering/acc-alpha-rule.md'))).toBe(false);
    // Two git repos and three full syncs (about 1.5 s on macOS). It is the first test of the file, so it also pays the
    // cold module load, and it took 63 s on the Windows runner against the 60 s default there.
  }, 180_000);

  it('rejects a global switch on a project rule and lists only the repo’s own rules', async () => {
    await expect(applySwitchChanges([{ kind: 'rule', id: 'alpha-rule', workspaceId: null, state: 'off' }], { source: 'cli', sync: false })).rejects.toThrow(
      /project rule of alpha/
    );
    await expect(applySwitchChanges([{ kind: 'rule', id: 'alpha-rule', workspaceId: 'beta', state: 'off' }], { source: 'cli', sync: false })).rejects.toThrow(
      /project rule of alpha/
    );
    const catalog = loadSwitchCatalog(root);
    const forAlpha = formatArtifactList('rule', catalog, readAllSwitches(), 'alpha');
    const forBeta = formatArtifactList('rule', catalog, readAllSwitches(), 'beta');
    expect(forAlpha).toContain('on  alpha-rule decidedBy: default [project rule: alpha]');
    expect(forAlpha).toContain('off alpha-draft');
    expect(forBeta).not.toContain('alpha-');
    expect(forBeta).toContain('shared-rule');
  });

  it('serves a project rule over MCP to its workspace only', async () => {
    const ids = (workspaceId: string) => getRules(root, {}, { workspaceId }).rules.map((item) => item.id);
    expect(ids('alpha')).toContain('alpha-rule');
    expect(ids('alpha')).not.toContain('alpha-draft');
    expect(ids('beta')).not.toContain('alpha-rule');
    expect(ids('beta')).toContain('shared-rule');
  });

  it('builds the generator brief for a synced workspace', async () => {
    const alpha = speckitRepo('alpha', false);
    write(path.join(alpha, 'package.json'), '{"name":"a","dependencies":{"next":"15"}}');
    write(path.join(alpha, '.specify/memory/constitution.md'), '# Constitution\n\n## I. Services Boundary\n');
    await syncRepo(alpha, { accRoot: root });
    const brief = generateRepoRules(root, 'alpha');
    expect(brief).toMatchObject({ workspace: 'alpha' });
    if ('error' in brief) throw new Error(brief.error);
    expect(brief.facts.root?.frameworks).toEqual(['next']);
    expect(brief.constitutionHeadings.map((item) => item.text)).toContain('I. Services Boundary');
    expect(brief.existingProjectRules.map((item) => item.id)).toEqual(['alpha-draft', 'alpha-rule']);
    expect(brief.instructions).toContain('enabled: false');
    expect(generateRepoRules(root, 'beta')).toHaveProperty('error');
    expect(generateRepoRules(root, 'nope')).toHaveProperty('error');
  });

  it('acc lint warns about a constitution repeat and still exits 0', async () => {
    const alpha = speckitRepo('alpha', false);
    write(path.join(alpha, '.specify/memory/constitution.md'), '# Constitution\n\n## III. Services Boundary\n');
    await syncRepo(alpha, { accRoot: root });
    write(
      path.join(root, 'registry/project/alpha/dup.md'),
      `---\nid: dup\ntitle: dup\nactivation: manual\nenabled: false\ntags: []\n---\n## Services Boundary\n\nText.\n`
    );
    const result = await capture(['lint']);
    expect(result.out).toContain('warn registry/project/alpha/dup.md');
    expect(result.code).toBe(0);
    write(path.join(root, 'registry/project/ghost/x.md'), projectRule('x'));
    expect((await capture(['lint'])).code).toBe(1);
  });
});

describe('Spec Kit skills without a per-tool install', () => {
  it('copies the skills to Kiro, leaves Cursor (Spec Kit’s own) alone, and tracks them as managed files', async () => {
    const alpha = speckitRepo('alpha');
    const source = readFileSync(path.join(alpha, '.cursor/skills/speckit-plan/SKILL.md'), 'utf8');
    const result = await syncRepo(alpha, { accRoot: root });
    const kiro = result.files.filter((file) => file.path.startsWith('.kiro/skills/'));
    expect(kiro.map((file) => file.path)).toEqual(['.kiro/skills/speckit-bug-fix/SKILL.md', '.kiro/skills/speckit-plan/SKILL.md']);
    expect(kiro.every((file) => file.status === 'managed' && file.targetId === 'kiro')).toBe(true);
    expect(result.files.some((file) => file.path.startsWith('.cursor/skills/'))).toBe(false);
    expect(readFileSync(path.join(alpha, '.kiro/skills/speckit-plan/SKILL.md'), 'utf8')).toBe(source);
    expect(readFileSync(path.join(alpha, '.cursor/skills/speckit-plan/SKILL.md'), 'utf8')).toBe(source);
    expect(readFileSync(path.join(alpha, '.git/info/exclude'), 'utf8')).toContain('.kiro/skills/speckit-plan/SKILL.md');
    expect(execFileSync('git', ['status', '--short'], { cwd: alpha, encoding: 'utf8' }).trim()).toBe('');
    // Drift is restored, and a changed source is re-rendered.
    writeFileSync(path.join(alpha, '.kiro/skills/speckit-plan/SKILL.md'), 'hand edit');
    await syncRepo(alpha, { accRoot: root });
    expect(readFileSync(path.join(alpha, '.kiro/skills/speckit-plan/SKILL.md'), 'utf8')).toBe(source);
    const changed = source.replace('END-OF-PLAN', 'NEW-ENDING');
    writeFileSync(path.join(alpha, '.cursor/skills/speckit-plan/SKILL.md'), changed);
    await syncRepo(alpha, { accRoot: root });
    expect(readFileSync(path.join(alpha, '.kiro/skills/speckit-plan/SKILL.md'), 'utf8')).toBe(changed);
  });

  it('the repo skill switch stops ACC’s copy and the MCP entry, never Spec Kit’s own file', async () => {
    const alpha = speckitRepo('alpha');
    await syncRepo(alpha, { accRoot: root });
    await applySwitchChanges([{ kind: 'skill', id: 'speckit-plan', workspaceId: 'alpha', state: 'off' }], { source: 'cli', sync: false });
    const result = await syncRepo(alpha, { accRoot: root });
    expect(result.files).toContainEqual(expect.objectContaining({ path: '.kiro/skills/speckit-plan/SKILL.md', status: 'remove' }));
    expect(existsSync(path.join(alpha, '.kiro/skills/speckit-plan'))).toBe(false);
    expect(existsSync(path.join(alpha, '.kiro/skills/speckit-bug-fix/SKILL.md'))).toBe(true);
    expect(existsSync(path.join(alpha, '.cursor/skills/speckit-plan/SKILL.md'))).toBe(true);
    expect(getSkill(root, 'speckit-plan', { workspaceId: 'alpha' })).toHaveProperty('error');
    expect(getSkill(root, 'speckit-bug-fix', { workspaceId: 'alpha' })).toHaveProperty('name', 'speckit-bug-fix');
  });

  it('removes ACC’s copy when the skill disappears from Spec Kit, and never touches a folder Spec Kit owns', async () => {
    const alpha = speckitRepo('alpha');
    await syncRepo(alpha, { accRoot: root });
    // Spec Kit later installs kiro-cli itself and writes the same files: ACC must back off without deleting them.
    const manifest = path.join(alpha, '.specify/integrations/kiro-cli.manifest.json');
    write(manifest, JSON.stringify({ files: { '.kiro/skills/speckit-plan/SKILL.md': 'h' } }));
    const state = JSON.parse(readFileSync(path.join(alpha, '.specify/integration.json'), 'utf8')) as { installed_integrations: string[] };
    state.installed_integrations.push('kiro-cli');
    writeFileSync(path.join(alpha, '.specify/integration.json'), JSON.stringify(state));
    const result = await syncRepo(alpha, { accRoot: root });
    expect(result.files.filter((file) => file.path.startsWith('.kiro/skills/') && file.status === 'managed')).toEqual([]);
    expect(existsSync(path.join(alpha, '.kiro/skills/speckit-plan/SKILL.md'))).toBe(true);
  });

  it('serves the whole skill body over MCP and clips only lists', async () => {
    const alpha = speckitRepo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const skill = getSkill(root, 'speckit-plan', { workspaceId: 'alpha' });
    if (!('body' in skill)) throw new Error('missing body');
    expect(skill.body.length).toBeGreaterThan(2000);
    expect(skill.body).toContain('END-OF-PLAN');
    expect(skill).toMatchObject({ speckit: { source: 'core', version: '1.0.14' } });
    const prompt = getPrompt(root, 'speckit-plan', { workspaceId: 'alpha' });
    expect('body' in prompt && prompt.body.includes('END-OF-PLAN')).toBe(true);
    const listed = listPrompts(root, { workspaceId: 'alpha' }).prompts.map((item) => item.id);
    expect(listed).toEqual(expect.arrayContaining(['speckit-plan', 'speckit-bug-fix', 'daily-report']));
    expect(JSON.stringify(listPrompts(root, { workspaceId: 'alpha' }))).not.toContain('END-OF-PLAN');
    expect(searchContent(root, 'speckit-bug-fix', 'skill', { workspaceId: 'alpha' }).hits.map((hit) => hit.id)).toContain('speckit-bug-fix');
    // Another repo, and an unscoped server, get none of them.
    expect(getSkill(root, 'speckit-plan', { workspaceId: 'beta' })).toHaveProperty('error');
    expect(listPrompts(root).prompts.some((item) => item.id.startsWith('speckit-'))).toBe(false);
  });

  it('offers nothing for a repo without .specify and says so', async () => {
    const beta = speckitRepo('beta', false);
    const result = await syncRepo(beta, { accRoot: root });
    expect(result.files.some((file) => file.path.includes('speckit'))).toBe(false);
    const status = speckitRepoStatus(beta, 'beta');
    expect(status.install).toBeNull();
    expect(status.message).toContain('Spec Kit not set up in this repo');
    expect(status.message).toContain('acc speckit install');
    expect(listPrompts(root, { workspaceId: 'beta' }).prompts.some((item) => item.id.startsWith('speckit-'))).toBe(false);
  });

  it('acc rules scan writes facts under ACC_HOME, and acc rules migrate copies the old folder once', async () => {
    const alpha = speckitRepo('alpha', false);
    await syncRepo(alpha, { accRoot: root });
    const scan = await capture(['rules', 'scan', 'alpha']);
    expect(scan.code).toBe(0);
    const facts = path.join(home, 'project', 'alpha', 'facts.json');
    expect(existsSync(facts)).toBe(true);
    expect(existsSync(path.join(root, 'registry/project/alpha/facts.json'))).toBe(false);
    expect(JSON.parse(readFileSync(facts, 'utf8')).workspaceId).toBe('alpha');

    // The old folder is still read before it is migrated.
    expect(loadSwitchCatalog().rules.some((item) => item.id === 'alpha-rule')).toBe(true);
    const first = await capture(['rules', 'migrate']);
    expect(first.out).toContain('copied 2');
    expect(existsSync(path.join(home, 'project', 'alpha', 'alpha-rule.md'))).toBe(true);
    expect(existsSync(path.join(root, 'registry/project/alpha/alpha-rule.md'))).toBe(true);
    const second = await capture(['rules', 'migrate']);
    expect(second.out).toContain('copied 0');
    expect((await capture(['lint'])).code).toBe(0);
  });
});
