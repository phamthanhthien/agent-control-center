import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { HERMES_HOOK_EVENTS, hermesToken, isHermesAccCommand } from '@acc/hooks-runtime';
import { initAcc } from '../commands/engine.js';
import { syncUser } from '../commands/userInstall.js';
import { run } from '../index.js';
import { describeHermesHooks, hermesHooksInstalled, installHermesHooks, readHermesHooksStatus, uninstallHermesHooks } from './hermesHooks.js';
import { hooksStatus, installHooks, planInstall, uninstallHooks } from './hooks.js';
import { readTelemetryConfig } from './telemetry.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME };
const NOW = new Date('2026-12-07T10:20:30');
const EVENTS = HERMES_HOOK_EVENTS.map((event) => event.native);

interface Env {
  acc: string;
  /** Plays the user's home: Hermes' folder is `<home>/.hermes`. */
  home: string;
  config: string;
}

function setup(): Env {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-hermes-hooks-'));
  const acc = path.join(root, 'acc-home');
  const home = path.join(root, 'home');
  mkdirSync(path.join(home, '.hermes'), { recursive: true });
  process.env.ACC_HOME = acc;
  process.env.HOME = home;
  initAcc(process.cwd());
  return { acc, home, config: path.join(home, '.hermes', 'config.yaml') };
}

const read = (file: string): string => readFileSync(file, 'utf8');
const backups = (env: Env): string[] => readdirSync(path.dirname(env.config)).filter((name) => name.startsWith('config.yaml.acc-backup-'));

/** The config.yaml shapes a real user can have. */
const FIXTURES = {
  plain: 'model:\n  default: anthropic/claude-sonnet-4.6\nagent:\n  max_turns: 60\n',
  comments: '# Hermes config of mine\n# keep this comment\nmodel:   x/y   # trailing comment\n\n\n# agent settings\nagent:\n    max_turns:   60  # many\n',
  withHooksOk:
    'hooks:\n  pre_tool_call:\n    - matcher: terminal\n      command: ~/.hermes/agent-hooks/block-rm-rf.sh\n  outbound:\n    - url: https://example.com/x\n      events: [on_session_end]\nhooks_auto_accept: false\nmodel: x\n',
  withHooksSameEvent: 'hooks:\n  post_tool_call:\n    - matcher: "write_file|patch"\n      command: ~/.hermes/agent-hooks/auto-format.sh\nmodel: x\n',
  inlineHooks: 'hooks: {post_tool_call: []}\nmodel: x\n',
  crlf: '# windows file\r\nmodel: x\r\nhooks:\r\n  pre_tool_call:\r\n    - command: C:/hooks/log.cmd\r\n',
  broken: 'model: [unclosed\nhooks:\n  - nope: : :\n',
  listRoot: '- a\n- b\n',
  hooksIsList: 'hooks:\n  - post_tool_call\n',
};

beforeEach(() => {
  delete process.env.ACC_HOME;
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('acc hooks install --target hermes: config.yaml variants', () => {
  it('adds the hooks to a plain file, keeps every earlier byte, backs the file up and records the install', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    const result = installHermesHooks({ home: env.home, node: 'node', now: NOW });
    expect(result.status).toBe('written');
    expect(result.events).toEqual(EVENTS);
    const after = read(env.config);
    expect(after.startsWith(FIXTURES.plain)).toBe(true);
    const parsed = parse(after) as { model: object; hooks: Record<string, { command: string; timeout: number }[]> };
    expect(parsed.model).toEqual({ default: 'anthropic/claude-sonnet-4.6' });
    expect(Object.keys(parsed.hooks)).toEqual(EVENTS);
    for (const event of EVENTS) {
      expect(parsed.hooks[event]).toHaveLength(1);
      expect(isHermesAccCommand(parsed.hooks[event]![0]!.command)).toBe(true);
      expect(parsed.hooks[event]![0]!.command).toContain(`hermes ${event}`);
      expect(parsed.hooks[event]![0]!.timeout).toBeLessThanOrEqual(5);
    }
    // A timestamped copy of the file as it was, next to it.
    expect(result.backup).toBe(`${env.config}.acc-backup-20261207-102030`);
    expect(read(result.backup!)).toBe(FIXTURES.plain);
    // The hook script and the machine switch are in place so the hooks record something.
    expect(existsSync(path.join(env.acc, 'bin', 'acc-hook.mjs'))).toBe(true);
    expect(readTelemetryConfig().enabled).toBe(true);
    expect(hermesHooksInstalled()).toBe(true);
    expect(result.note).toContain('approve');
  });

  it('is idempotent: a second run writes nothing and takes no second backup', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.comments);
    installHermesHooks({ home: env.home, node: 'node', now: NOW });
    const once = read(env.config);
    const again = installHermesHooks({ home: env.home, node: 'node', now: new Date('2026-12-07T10:20:31') });
    expect(again.status).toBe('unchanged');
    expect(read(env.config)).toBe(once);
    expect(backups(env)).toHaveLength(1);
  });

  it('keeps comments, blank lines and odd spacing byte for byte outside the region', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.comments);
    installHermesHooks({ home: env.home, node: 'node', now: NOW });
    const after = read(env.config);
    expect(after.startsWith(FIXTURES.comments)).toBe(true);
    expect(after).toContain('# keep this comment\nmodel:   x/y   # trailing comment\n\n\n# agent settings');
    uninstallHermesHooks({ home: env.home, now: NOW });
    expect(read(env.config)).toBe(FIXTURES.comments);
  });

  it("merges into the user's own hooks block when no event collides, and uninstall gives back their file", () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.withHooksOk);
    const result = installHermesHooks({ home: env.home, node: 'node', now: NOW });
    expect(result.status).toBe('written');
    const parsed = parse(read(env.config)) as { hooks: Record<string, unknown>; hooks_auto_accept: boolean; model: string };
    expect(Object.keys(parsed.hooks).sort()).toEqual([...EVENTS, 'outbound', 'pre_tool_call'].sort());
    // The user's own pre_tool_call guard and the outbound webhook are untouched.
    expect(parsed.hooks.pre_tool_call).toEqual([{ matcher: 'terminal', command: '~/.hermes/agent-hooks/block-rm-rf.sh' }]);
    expect(parsed.hooks.outbound).toEqual([{ url: 'https://example.com/x', events: ['on_session_end'] }]);
    expect(parsed.hooks_auto_accept).toBe(false);
    uninstallHermesHooks({ home: env.home, now: NOW });
    expect(read(env.config)).toBe(FIXTURES.withHooksOk);
  });

  it('does not write when the user already has one of the events: prints the snippet instead', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.withHooksSameEvent);
    const result = installHermesHooks({ home: env.home, node: 'node', now: NOW });
    expect(result.status).toBe('manual');
    expect(result.note).toMatch(/already has an `post_tool_call` entry/);
    expect(read(env.config)).toBe(FIXTURES.withHooksSameEvent);
    expect(backups(env)).toHaveLength(0);
    expect(hermesHooksInstalled()).toBe(false);
    expect(existsSync(path.join(env.acc, 'bin', 'acc-hook.mjs'))).toBe(false);
    expect(readTelemetryConfig().enabled).toBe(false);
    // The snippet is valid YAML with every ACC hook, ready to paste.
    const snippet = parse(result.snippet!) as { hooks: Record<string, { command: string }[]> };
    expect(Object.keys(snippet.hooks)).toEqual(EVENTS);
    const text = describeHermesHooks(result, 'install');
    expect(text).toContain('manual hermes user');
    expect(text).toContain('Paste this into config.yaml');
    expect(text).toContain('    hooks:\n      on_session_start:');
  });

  it('does not write into a file it cannot edit safely, and says why', () => {
    for (const [name, text, reason] of [
      ['inline hooks', FIXTURES.inlineHooks, /not a block mapping/],
      ['unparseable', FIXTURES.broken, /not valid YAML/],
      ['root is a list', FIXTURES.listRoot, /not a YAML mapping/],
      ['hooks is a list', FIXTURES.hooksIsList, /not a mapping/],
    ] as const) {
      const env = setup();
      writeFileSync(env.config, text);
      const result = installHermesHooks({ home: env.home, node: 'node', now: NOW });
      expect(result.status, name).toBe('manual');
      expect(result.note, name).toMatch(reason);
      expect(result.snippet, name).toContain('hooks:');
      expect(read(env.config), name).toBe(text);
      expect(backups(env), name).toHaveLength(0);
    }
  });

  it('does not create config.yaml: Hermes writes it on first setup', () => {
    const env = setup();
    const result = installHermesHooks({ home: env.home, node: 'node', now: NOW });
    expect(result.status).toBe('manual');
    expect(result.note).toContain('hermes setup');
    expect(existsSync(env.config)).toBe(false);
    expect(result.snippet).toContain('post_tool_call:');
  });

  it('keeps CRLF line endings and still parses', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.crlf);
    expect(installHermesHooks({ home: env.home, node: 'node', now: NOW }).status).toBe('written');
    const after = read(env.config);
    expect(after.replace(/\r\n/g, '')).not.toContain('\n');
    expect(after.startsWith(FIXTURES.crlf.split('hooks:')[0]!)).toBe(true);
    const parsed = parse(after) as { hooks: Record<string, unknown> };
    expect(Object.keys(parsed.hooks)).toContain('on_session_finalize');
    uninstallHermesHooks({ home: env.home, now: NOW });
    expect(read(env.config)).toBe(FIXTURES.crlf);
  });

  it('keeps the file permissions', () => {
    if (process.platform === 'win32') return;
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    chmodSync(env.config, 0o600);
    installHermesHooks({ home: env.home, node: 'node', now: NOW });
    expect(statSync(env.config).mode & 0o777).toBe(0o600);
  });

  it('dry run writes nothing, not even the backup, the hook script or the state', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    const result = installHermesHooks({ home: env.home, node: 'node', dryRun: true, now: NOW });
    expect(result.status).toBe('written');
    expect(result.dryRun).toBe(true);
    expect(read(env.config)).toBe(FIXTURES.plain);
    expect(backups(env)).toHaveLength(0);
    expect(existsSync(path.join(env.acc, 'bin', 'acc-hook.mjs'))).toBe(false);
    expect(hermesHooksInstalled()).toBe(false);
    expect(describeHermesHooks(result, 'install')).toContain('dry-run: nothing written');
  });

  it('tells the user Hermes asks for approval on first use, and that it is untested', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    const text = describeHermesHooks(installHermesHooks({ home: env.home, node: 'node', now: NOW }), 'install');
    expect(text).toContain('asks you to approve each of these hooks the first time');
    expect(text).toContain('hermes hooks list');
    expect(text).toContain('--accept-hooks');
    expect(text).toContain('Untested with a real Hermes');
  });

  it('writes the command Hermes will run: node, the hook script and the event', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    installHermesHooks({ home: env.home, node: '/opt/node 22/bin/node', now: NOW });
    const hooks = (parse(read(env.config)) as { hooks: Record<string, { command: string }[]> }).hooks;
    // The temp folder decides whether the script path needs quotes (a space, or `~` in a Windows 8.3 name like RUNNER~1).
    const shim = hermesToken(path.join(env.acc, 'bin', 'acc-hook.mjs'));
    expect(hooks.post_tool_call![0]!.command).toBe(`"/opt/node 22/bin/node" ${shim} hermes post_tool_call`);
  });
});

describe('acc hooks uninstall --target hermes', () => {
  it('removes the region and the state, keeps the user hooks, and leaves other hook files alone', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.withHooksOk);
    installHermesHooks({ home: env.home, node: 'node', now: NOW });
    const out = uninstallHermesHooks({ home: env.home, now: new Date('2026-12-07T10:30:00') });
    expect(out.status).toBe('removed');
    expect(read(env.config)).toBe(FIXTURES.withHooksOk);
    expect(hermesHooksInstalled()).toBe(false);
    expect(readTelemetryConfig().enabled).toBe(false);
    expect(read(out.backup!)).toContain('# >>> acc-hermes-hooks');
  });

  it('says so when nothing is installed or the file is gone', () => {
    const env = setup();
    expect(uninstallHermesHooks({ home: env.home }).status).toBe('missing');
    writeFileSync(env.config, FIXTURES.plain);
    expect(uninstallHermesHooks({ home: env.home }).status).toBe('not-installed');
    expect(read(env.config)).toBe(FIXTURES.plain);
  });

  it('dry run changes nothing', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    installHermesHooks({ home: env.home, node: 'node', now: NOW });
    const installed = read(env.config);
    expect(uninstallHermesHooks({ home: env.home, dryRun: true }).status).toBe('removed');
    expect(read(env.config)).toBe(installed);
    expect(hermesHooksInstalled()).toBe(true);
  });

  it('leaves telemetry on while another tool still has hooks installed', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    writeFileSync(path.join(env.acc, 'hooks-state.json'), JSON.stringify({ version: 1, files: { '/x/hooks.json': { target: 'cursor' } } }));
    installHermesHooks({ home: env.home, node: 'node', now: NOW });
    uninstallHermesHooks({ home: env.home, now: NOW });
    expect(readTelemetryConfig().enabled).toBe(true);
  });
});

describe('Hermes hooks are never installed implicitly', () => {
  const ws = (env: Env) => {
    const repo = path.join(env.home, '..', 'repo');
    mkdirSync(repo, { recursive: true });
    return [{ id: 'app', path: repo, delivery: 'local' as const }];
  };

  it('installHooks (what `acc hooks install --all` runs) does not touch config.yaml, and `hermes` is not a workspace hook target', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    const result = installHooks({ workspaces: ws(env), home: env.home, node: 'node', scope: 'user' });
    expect(result.items.some((item) => item.target === 'hermes')).toBe(false);
    expect(read(env.config)).toBe(FIXTURES.plain);
    expect(hermesHooksInstalled()).toBe(false);
    expect(() => planInstall({ workspaces: ws(env), targets: ['hermes'], home: env.home })).toThrow(/Unknown target: hermes/);
    uninstallHooks({ workspaces: [], all: true });
    expect(read(env.config)).toBe(FIXTURES.plain);
  });

  it('acc init / acc sync --user with the hermes target on writes the MCP entry, not the hooks', () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    syncUser({ home: env.home, targets: ['hermes'], accRoot: process.cwd() });
    const text = read(env.config);
    expect(text).toContain('# >>> agent-control-center');
    expect(text).not.toContain('acc-hermes-hooks');
    expect(text).not.toContain('acc-hook.mjs');
    expect(parse(text)).not.toHaveProperty('hooks');
  });

  it('the CLI: --all and no target skip Hermes; --target hermes installs it; uninstall --all leaves it and says so', async () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    const out: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    const hermesHome = path.dirname(env.config);
    try {
      await run(['hooks', 'install', '--all', '--dry-run']);
      expect(read(env.config)).toBe(FIXTURES.plain);
      expect(out.join('')).not.toContain('hermes');
      out.length = 0;
      await run(['hooks', 'install', '--target', 'hermes', '--hermes-home', hermesHome, '--dry-run']);
      expect(out.join('')).toContain('dry-run: nothing written');
      expect(out.join('')).toContain('would update hermes user');
      expect(read(env.config)).toBe(FIXTURES.plain);
      out.length = 0;
      await run(['hooks', 'install', '--target', 'hermes', '--hermes-home', hermesHome]);
      expect(out.join('')).toContain('update hermes user');
      expect(out.join('')).toContain('Untested with a real Hermes');
      expect(read(env.config)).toContain('# >>> acc-hermes-hooks');
      out.length = 0;
      await run(['hooks', 'uninstall', '--all']);
      expect(out.join('')).toContain('hermes hooks are still installed: acc hooks uninstall --target hermes');
      expect(read(env.config)).toContain('# >>> acc-hermes-hooks');
      out.length = 0;
      await run(['hooks', 'uninstall', '--target', 'hermes', '--hermes-home', hermesHome]);
      expect(out.join('')).toContain('removed hermes');
      expect(read(env.config)).toBe(FIXTURES.plain);
    } finally {
      process.stdout.write = write;
    }
  });
});

describe('acc hooks status reports Hermes', () => {
  it('says nothing when Hermes is not set up and no hooks were installed', async () => {
    const env = setup();
    mkdirSync(path.join(env.home, 'empty'), { recursive: true });
    const status = await hooksStatus({ workspaces: [], home: path.join(env.home, 'empty') });
    expect(status.hermes).toBeNull();
  });

  it('offers the opt-in when Hermes is set up but the hooks are not installed', async () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    const status = await hooksStatus({ workspaces: [], home: env.home });
    expect(status.hermes).toMatchObject({ installed: false, entries: 0, expected: EVENTS.length, hermesPresent: true, untested: true });
    expect(status.hermes!.actions[0]).toContain('acc hooks install --target hermes');
  });

  it('counts the installed hooks, says they are waiting for approval and untested', async () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    installHermesHooks({ home: env.home, node: 'node', now: NOW });
    const status = await hooksStatus({ workspaces: [], home: env.home });
    expect(status.hermes).toMatchObject({ installed: true, entries: EVENTS.length, expected: EVENTS.length, lastSeenAt: null });
    expect(status.hermes!.actions.join(' ')).toContain('asks you to approve');
    expect(readHermesHooksStatus({ home: env.home }).installed).toBe(true);
  });

  it('notices when the region was edited down to fewer hooks', async () => {
    const env = setup();
    writeFileSync(env.config, FIXTURES.plain);
    installHermesHooks({ home: env.home, node: 'node', now: NOW });
    const text = read(env.config).replace(/ {2}pre_llm_call:\n {4}- command: .*\n {6}timeout: 5\n/, '');
    writeFileSync(env.config, text);
    const status = await hooksStatus({ workspaces: [], home: env.home });
    expect(status.hermes?.entries).toBe(EVENTS.length - 1);
    expect(status.hermes!.actions.join(' ')).toContain(`Only ${EVENTS.length - 1} of ${EVENTS.length}`);
  });
});
