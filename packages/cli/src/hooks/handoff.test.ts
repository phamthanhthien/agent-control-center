import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type IngestResult } from '@acc/db';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { runHook } from '@acc/hooks-runtime';
import { initAcc } from '../commands/engine.js';
import { agentPlistPath, agentStatus, handoffCommand, installIngestAgent, renderAgentPlist, routeIngest, tick, uninstallIngestAgent } from './handoff.js';
import { setTelemetry } from './telemetry.js';
import { refreshContentRoots } from '../sessions/content.js';

// Each handoff command below starts several real git processes (branch, log, status, merge-base), about 40 per test.
// Under a full parallel test run one git spawn took up to 2 s, so these tests get more than the 20 s default.
const GIT_HEAVY = { timeout: 60_000 };

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME, clip: process.env.ACC_NO_CLIPBOARD, kiro: process.env.ACC_KIRO_CLI };
const FAKE_GH = `ghp_${'x'.repeat(36)}`;

interface Env {
  acc: string;
  home: string;
  repo: string;
}

function setup(id = 'admin-portal'): Env {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-handoff-cli-')));
  const acc = path.join(root, 'acc-home');
  const home = path.join(root, 'home');
  const repo = path.join(root, 'repo');
  mkdirSync(home, { recursive: true });
  mkdirSync(repo, { recursive: true });
  process.env.ACC_HOME = acc;
  process.env.HOME = home;
  process.env.ACC_NO_CLIPBOARD = '1';
  execFileSync('git', ['init', '-q', '-b', 'feature/update'], { cwd: repo });
  initAcc(process.cwd());
  const db = openDatabase(path.join(acc, 'acc.db'));
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run(id, repo);
  closeDatabase(db);
  setTelemetry(true);
  refreshContentRoots();
  return { acc, home, repo };
}

async function hook(env: Env, native: string, payload: Record<string, unknown>): Promise<void> {
  await runHook(['kiro', native], { ACC_HOME: env.acc }, Readable.from([JSON.stringify({ cwd: env.repo, session_id: 'k-1', ...payload })]));
}

beforeEach(() => {
  delete process.env.VITEST_HANDOFF;
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
    ['ACC_NO_CLIPBOARD', saved.clip],
    ['ACC_KIRO_CLI', saved.kiro],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('acc handoff write --summarize', GIT_HEAVY, () => {
  it('writes the narrative with the chosen tool, and keeps the automatic summary when the tool is missing', async () => {
    const env = setup();
    await hook(env, 'userPromptSubmit', { prompt: 'Add the export button to the orders page' });
    await hook(env, 'stop', { assistant_response: 'done' });
    process.env.ACC_KIRO_CLI = path.join(env.home, 'no-such-kiro');
    const skipped = await handoffCommand(['write', '--summarize'], env.repo);
    expect(skipped).toContain('summarize skipped (unavailable');
    expect(skipped).toContain('kept the automatic summary');
    expect(await handoffCommand(['write', '--summarize', '--tool', 'bogus'], env.repo)).toContain('unknown --tool bogus');

    const fake = path.join(env.home, 'fake-kiro.js');
    writeFileSync(
      fake,
      "const a = process.argv.slice(2);\nif (a[0] === 'whoami') { console.log('Logged in'); process.exit(0); }\nconsole.log(JSON.stringify({ goal: 'Ship the export button', done: 'Button added', decisions: '', next: 'Write tests' }));\n"
    );
    process.env.ACC_KIRO_CLI = fake;
    expect(await handoffCommand(['write', '--summarize'], env.repo)).toContain('narrative written by kiro');
    expect(await handoffCommand(['show'], env.repo)).toContain('Ship the export button');

    expect(await handoffCommand(['summarizer', 'off', '--all'], env.repo)).toContain('summarize tool: off');
    expect(await handoffCommand(['write', '--summarize'], env.repo)).toContain('summarize skipped (disabled');
    expect(await handoffCommand(['status'], env.repo)).toContain('summarize off');
    expect(await handoffCommand(['summarizer', 'inherit', '--all'], env.repo)).toContain('default (kiro)');
  });
});

describe('acc handoff', GIT_HEAVY, () => {
  it('shows, lists, copies, recomputes, switches and clears a handoff', async () => {
    const env = setup();
    // Inject is off until the config default or the repo turns it on.
    expect(await handoffCommand(['inject', 'on', '--workspace', 'admin-portal'], env.repo)).toContain('inject on');
    await hook(env, 'userPromptSubmit', { prompt: `Add the export button, token ${FAKE_GH}` });
    await hook(env, 'postToolUse', {
      tool_name: 'write',
      tool_input: { command: 'create', path: 'src/export.ts', content: 'a\nb' },
      tool_response: { items: [] },
    });
    await hook(env, 'stop', { assistant_response: 'done' });

    const shown = await handoffCommand(['show'], env.repo);
    expect(shown).toContain('# Bàn giao · admin-portal · feature/update');
    expect(shown).toContain('Add the export button');
    expect(shown).toContain('src/export.ts');
    expect(shown).not.toContain(FAKE_GH);

    expect(await handoffCommand(['list'], env.repo)).toContain('admin-portal · feature/update');
    const copied = await handoffCommand(['copy'], env.repo);
    expect(copied).toContain('no clipboard tool found');
    expect(copied).toContain('xác nhận lại mục tiêu');
    expect(await handoffCommand(['write'], env.repo)).toContain('recomputed');
    const mirror = path.join(env.acc, 'handoff', 'admin-portal', 'feature__update.md');
    expect(existsSync(mirror)).toBe(true);
    // Nothing is written into the repo (spec §12 Q3).
    expect(existsSync(path.join(env.repo, '.agents', 'handoff'))).toBe(false);

    expect(await handoffCommand(['status'], env.repo)).toContain('admin-portal: handoff on, inject on');
    expect(await handoffCommand(['inject', 'off', '--workspace', 'admin-portal'], env.repo)).toContain('inject off');
    expect((JSON.parse(readFileSync(path.join(env.acc, 'handoff.json'), 'utf8')) as { roots: { inject: boolean }[] }).roots.map((root) => root.inject)).toEqual(
      [false]
    );

    expect(await handoffCommand(['off'], env.repo)).toContain('handoff off');
    expect(await handoffCommand(['show'], env.repo)).toBe('handoff is off for admin-portal');
    expect(existsSync(mirror)).toBe(false);
    expect(await handoffCommand(['on'], env.repo)).toContain('handoff on');
    expect(await handoffCommand(['show'], env.repo)).toContain('Add the export button');
    expect(await handoffCommand(['clear'], env.repo)).toContain('cleared 1 handoff');
    expect(await handoffCommand(['show'], env.repo)).toContain('no handoff');
    expect(await handoffCommand(['tick'], env.repo)).toBe('');
  });

  it('writes the LaunchAgent with the right command and respects an opt-out', () => {
    const env = setup();
    const text = renderAgentPlist({ node: '/usr/bin/node', acc: '/opt/acc/bin/acc.js', home: env.acc });
    expect(text).toContain('<string>com.acc.ingest</string>');
    expect(text).toContain('<string>handoff</string>');
    expect(text).toContain('<string>tick</string>');
    expect(text).toContain(`<string>${path.join(env.acc, 'spool')}</string>`);

    expect(installIngestAgent({ home: env.home, load: false, node: '/usr/bin/node', acc: '/opt/acc/bin/acc.js' })).toBe(true);
    expect(existsSync(agentPlistPath(env.home))).toBe(true);
    expect(agentStatus(env.home).installed).toBe(true);
    expect(uninstallIngestAgent({ home: env.home, load: false })).toBe(true);
    expect(existsSync(agentPlistPath(env.home))).toBe(false);
    // Opted out: a later sync does not bring it back.
    expect(agentStatus(env.home).optedOut).toBe(true);
    expect(installIngestAgent({ home: env.home, load: false })).toBe(false);
    expect(installIngestAgent({ home: env.home, load: false, force: true })).toBe(true);
  });
});

describe('acc handoff tick ingest routing', () => {
  const emptyPass = (): IngestResult => ({
    files: 0,
    events: 0,
    sessions: 0,
    duplicates: 0,
    malformed: 0,
    droppedUnregistered: 0,
    ignoredGhosts: 0,
    spoolOverflow: false,
    matchedMcpCalls: 0,
    pruned: null,
  });

  afterEach(() => {
    delete process.env.ACC_INGEST_MODE;
  });

  it('asks the running server for the spool pass in server mode', GIT_HEAVY, async () => {
    const env = setup();
    process.env.ACC_INGEST_MODE = 'server';
    let passes = 0;
    const stopped = runServer(createContainer({ home: env.acc, schemaVersion: 'test', appVersion: 'test' }), {
      home: env.acc,
      appVersion: 'test',
      reconcileMs: 3_600_000,
      ingest: () => {
        passes += 1;
        return emptyPass();
      },
    });
    await waitForServer(env.acc);
    const before = passes;
    expect(await tick()).toBe('');
    expect(passes).toBeGreaterThan(before);
    await stopServer(env.acc);
    await stopped;
  });

  it('ingests itself when no server answers, in server and in direct mode', GIT_HEAVY, async () => {
    const env = setup();
    for (const mode of ['server', 'direct'] as const) {
      process.env.ACC_INGEST_MODE = mode;
      await expect(routeIngest({ autoPrune: false, handoff: 'never' })).resolves.toBeUndefined();
      expect(existsSync(path.join(env.acc, 'ingest.lock'))).toBe(false);
    }
  });
});
