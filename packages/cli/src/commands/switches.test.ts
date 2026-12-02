import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { databaseBackup } from './commands.js';
import { accBinPath, initAcc, mcpServersFor, resolveMcpServers, syncRepo } from './engine.js';
import { run } from '../index.js';
import { SwitchValidationError, applySwitchChanges, artifactRows, doctorReport, lintStoredSwitches, loadSwitchCatalog, readAllSwitches } from './switches.js';

const previous = process.env.ACC_HOME;
const cwd = process.cwd();
let root = '';
let home = '';

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function rule(id: string, extra = ''): string {
  return `---\nid: ${id}\ntitle: ${id}\ndescription: ${id}\nactivation: always\ncritical: false\n${extra}tags: []\npriority: 50\n---\nBody of ${id}.\n`;
}

function repo(name: string): string {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), 'acc-ws-')), name);
  mkdirSync(dir);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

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
  write(path.join(root, 'registry/rules/base/docs-english.md'), rule('docs-english'));
  write(path.join(root, 'registry/rules/seller/seller-only.md'), rule('seller-only', 'enabled: false\n'));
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

describe('switches in sync', () => {
  it('renders a rule for one repo and not for another, and writes --workspace into the MCP config', async () => {
    const alpha = repo('alpha');
    const beta = repo('beta');
    await applySwitchChanges([{ kind: 'rule', id: 'docs-english', workspaceId: 'alpha', state: 'off' }], { source: 'cli', sync: false });
    const one = await syncRepo(alpha, { accRoot: root });
    const two = await syncRepo(beta, { accRoot: root });
    expect(one.files.some((file) => file.path.endsWith('docs-english.mdc'))).toBe(false);
    expect(two.files.some((file) => file.path.endsWith('docs-english.mdc'))).toBe(true);
    expect(one.files.some((file) => file.path.endsWith('acc-bootstrap.mdc'))).toBe(true);
    const mcp = JSON.parse(readFileSync(path.join(alpha, '.cursor/mcp.json'), 'utf8')) as { mcpServers: { acc: { command: string; args: string[] } } };
    expect(mcp.mcpServers.acc.command).toBe(process.execPath);
    expect(mcp.mcpServers.acc.args).toEqual([accBinPath(), 'mcp', 'serve', '--workspace', 'alpha']);
    expect(path.isAbsolute(mcp.mcpServers.acc.args[0] ?? '')).toBe(true);
    expect(readFileSync(path.join(alpha, '.kiro/settings/mcp.json'), 'utf8')).toContain('"--workspace"');
  });

  it('adds --workspace to the ACC server by id or by trailing `mcp serve`, once, and leaves other servers alone', () => {
    const resolved = resolveMcpServers([
      { id: 'acc', command: 'acc', args: ['mcp', 'serve'] },
      { id: 'renamed', command: '/n/node', args: ['/x/acc.js', 'mcp', 'serve'] },
      { id: 'other', command: 'npx', args: ['-y', 'x'] },
    ]);
    const once = mcpServersFor(resolved, 'alpha');
    expect(once[0]).toMatchObject({ command: process.execPath, args: [accBinPath(), 'mcp', 'serve', '--workspace', 'alpha'] });
    expect(once[1]?.args).toEqual(['/x/acc.js', 'mcp', 'serve', '--workspace', 'alpha']);
    expect(once[2]?.args).toEqual(['-y', 'x']);
    expect(mcpServersFor(once, 'beta')[0]?.args).toEqual([accBinPath(), 'mcp', 'serve', '--workspace', 'beta']);
  });

  it('keeps a repo-specific rule off until a repo turns it on', async () => {
    const alpha = repo('alpha');
    expect((await syncRepo(alpha, { accRoot: root })).files.some((file) => file.path.includes('seller-only'))).toBe(false);
    await applySwitchChanges([{ kind: 'rule', id: 'seller-only', workspaceId: 'alpha', state: 'on' }], { source: 'cli', sync: false });
    expect((await syncRepo(alpha, { accRoot: root })).files.some((file) => file.path.includes('seller-only'))).toBe(true);
  });

  it('removes the file of a rule that was switched off, and leaves a hand-edited one', async () => {
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const file = path.join(alpha, '.cursor/rules/acc/docs-english.mdc');
    expect(existsSync(file)).toBe(true);
    await applySwitchChanges([{ kind: 'rule', id: 'docs-english', workspaceId: 'alpha', state: 'off' }], { source: 'cli', sync: false });
    const original = readFileSync(file, 'utf8');
    // The file is a link into `.acc/`; replace the link itself so the edit is the owner's own file.
    rmSync(file);
    writeFileSync(file, 'edited by hand\n');
    const kept = await syncRepo(alpha, { accRoot: root });
    expect(existsSync(file)).toBe(true);
    expect(kept.files.find((item) => item.path.endsWith('docs-english.mdc'))?.status).toBe('kept-modified');
    writeFileSync(file, original);
    await syncRepo(alpha, { accRoot: root });
    expect(existsSync(file)).toBe(false);
  });

  it('dry-run shows the rule gone and writes nothing', async () => {
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    await applySwitchChanges([{ kind: 'rule', id: 'docs-english', workspaceId: 'alpha', state: 'off' }], { source: 'cli', sync: false });
    const dry = await syncRepo(alpha, { accRoot: root, dryRun: true });
    expect(dry.files.find((item) => item.path.endsWith('docs-english.mdc'))?.status).toBe('remove');
    expect(existsSync(path.join(alpha, '.cursor/rules/acc/docs-english.mdc'))).toBe(true);
  });

  it('applies a global off to every synced workspace when the batch is applied with sync', async () => {
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const result = await applySwitchChanges([{ kind: 'rule', id: 'docs-english', workspaceId: null, state: 'off' }], { source: 'api' });
    expect(result.syncs).toEqual([expect.objectContaining({ workspaceId: 'alpha', ok: true })]);
    expect(existsSync(path.join(alpha, '.cursor/rules/acc/docs-english.mdc'))).toBe(false);
  });

  it('skips a stored workspace whose folder is gone, without failing and without deleting rows', async () => {
    const alpha = repo('alpha');
    await syncRepo(alpha, { accRoot: root });
    const gone = repo('beta');
    await syncRepo(gone, { accRoot: root });
    rmSync(gone, { recursive: true, force: true });
    const result = await applySwitchChanges([{ kind: 'rule', id: 'docs-english', workspaceId: null, state: 'off' }], { source: 'api' });
    const beta = result.syncs.find((item) => item.workspaceId === 'beta');
    expect(beta).toMatchObject({ ok: true });
    expect(beta?.message).toContain('skipped (path missing)');
    expect(result.syncs.find((item) => item.workspaceId === 'alpha')).toMatchObject({ ok: true });
    expect(existsSync(path.join(alpha, '.cursor/rules/acc/docs-english.mdc'))).toBe(false);
    const db = openDatabase(path.join(home, 'acc.db'));
    const ids = (db.$sqlite.prepare('SELECT id FROM workspaces').all() as { id: string }[]).map((row) => row.id).sort();
    closeDatabase(db);
    expect(ids).toEqual(['alpha', 'beta']);
  });
});

describe('acc rule and acc skill commands', () => {
  it('lists decidedBy: workspace and refuses to turn off a locked rule', async () => {
    expect((await capture(['rule', 'off', 'docs-english', '--workspace', 'alpha'])).code).toBe(0);
    const listed = await capture(['rule', 'list', '--workspace', 'alpha']);
    expect(listed.out).toContain('off docs-english decidedBy: workspace');
    expect((await capture(['rule', 'list', '--workspace', 'beta'])).out).toContain('on  docs-english decidedBy: default');
    const locked = await capture(['rule', 'off', 'acc-bootstrap']);
    expect(locked.code).toBe(1);
    expect(locked.err).toContain('locked');
    expect(readAllSwitches().some((item) => item.artifactId === 'acc-bootstrap')).toBe(false);
  });

  it('inherit without --workspace resets the global switch to the default', async () => {
    await capture(['skill', 'off', 'daily-report']);
    expect((await capture(['skill', 'list'])).out).toContain('off daily-report decidedBy: global');
    await capture(['skill', 'inherit', 'daily-report']);
    expect((await capture(['skill', 'list'])).out).toContain('on  daily-report decidedBy: default');
    expect(readAllSwitches()).toEqual([]);
  });

  it('rejects unknown ids and workspaces', async () => {
    expect((await capture(['rule', 'off', 'nope'])).err).toContain('Unknown rule nope');
    expect((await capture(['rule', 'off', 'docs-english', '--workspace', 'ghost'])).err).toContain('Unknown workspace ghost');
  });
});

describe('resolution table', () => {
  it('previews every global and repo choice with the same resolver', () => {
    const catalog = loadSwitchCatalog(root);
    const [docs] = artifactRows('rule', catalog, []).filter((row) => row.id === 'docs-english');
    expect(docs?.table.inherit.inherit).toEqual({ on: true, decidedBy: 'default' });
    expect(docs?.table.off.inherit).toEqual({ on: false, decidedBy: 'global' });
    expect(docs?.table.off.on).toEqual({ on: true, decidedBy: 'workspace' });
    expect(docs?.table.on.off).toEqual({ on: false, decidedBy: 'workspace' });
    const boot = artifactRows('rule', catalog, []).find((row) => row.id === 'acc-bootstrap');
    expect(boot?.table.off.off).toEqual({ on: true, decidedBy: 'locked' });
    const seller = artifactRows('rule', catalog, []).find((row) => row.id === 'seller-only');
    expect(seller?.table.inherit.inherit).toEqual({ on: false, decidedBy: 'default' });
  });
});

describe('batches, lint, doctor, db', () => {
  it('writes nothing when one change in the batch is invalid', async () => {
    await expect(
      applySwitchChanges(
        [
          { kind: 'rule', id: 'docs-english', workspaceId: 'alpha', state: 'off' },
          { kind: 'rule', id: 'acc-bootstrap', workspaceId: 'alpha', state: 'off' },
        ],
        { source: 'api', sync: false }
      )
    ).rejects.toBeInstanceOf(SwitchValidationError);
    expect(readAllSwitches()).toEqual([]);
  });

  it('reports orphans in lint and doctor, keeps the rows, and inherit removes them', async () => {
    const db = openDatabase(path.join(home, 'acc.db'));
    const insert = db.$sqlite.prepare("INSERT INTO artifact_switches (kind, artifact_id, workspace_id, state, updated_at) VALUES (?, ?, ?, 'off', 'x')");
    insert.run('rule', 'gone', 'alpha');
    insert.run('rule', 'docs-english', 'ghost');
    insert.run('rule', 'acc-bootstrap', null);
    closeDatabase(db);
    const issues = lintStoredSwitches(root).map((issue) => issue.message);
    expect(issues).toHaveLength(3);
    expect(issues.some((message) => message.includes('acc rule inherit gone --workspace alpha'))).toBe(true);
    expect(doctorReport(root).filter((line) => line.startsWith('warn') && line.includes('orphaned'))).toHaveLength(2);
    expect((await capture(['lint'])).code).toBe(1);
    expect(loadSwitchCatalog(root).rules.map((item) => item.id)).not.toContain('gone');
    expect((await capture(['rule', 'inherit', 'gone', '--workspace', 'alpha'])).code).toBe(0);
    expect(readAllSwitches()).toHaveLength(2);
  });

  it('includes the switch tables in a backup', async () => {
    await applySwitchChanges([{ kind: 'rule', id: 'docs-english', workspaceId: null, state: 'off' }], { source: 'cli', sync: false });
    const copy = databaseBackup();
    const db = openDatabase(copy);
    const rows = db.$sqlite.prepare('SELECT (SELECT count(*) FROM artifact_switches) AS s, (SELECT count(*) FROM artifact_switch_changes) AS c').get() as {
      s: number;
      c: number;
    };
    closeDatabase(db);
    expect({ s: Number(rows.s), c: Number(rows.c) }).toEqual({ s: 1, c: 1 });
  });
});
