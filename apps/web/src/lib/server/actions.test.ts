import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initAcc, readAllSwitches, readTelemetryConfig, syncRepo } from '@acc/cli';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { applySwitchChanges, restoreWorkspace, runDoctor, setTelemetryEnabled, syncWorkspace } from './actions';

const previousHome = process.env.ACC_HOME;
const cwd = process.cwd();
let root = '';
let alpha = '';

function put(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

beforeEach(async () => {
  hostHeader.value = '127.0.0.1:3456';
  root = mkdtempSync(path.join(tmpdir(), 'acc-web-root-'));
  process.env.ACC_HOME = mkdtempSync(path.join(tmpdir(), 'acc-web-home-'));
  put(
    path.join(root, 'acc.config.yaml'),
    'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\nworkspaces:\n  - { id: alpha }\n'
  );
  put(
    path.join(root, 'registry/bootstrap/acc-bootstrap.md'),
    '---\nid: acc-bootstrap\ntitle: boot\nactivation: always\ncritical: true\nlocked: true\n---\nCall get_rules.\n'
  );
  put(path.join(root, 'registry/rules/docs-english.md'), '---\nid: docs-english\ntitle: Docs\nactivation: always\n---\nEnglish.\n');
  process.chdir(root);
  initAcc(root);
  alpha = path.join(mkdtempSync(path.join(tmpdir(), 'acc-web-ws-')), 'alpha');
  mkdirSync(alpha);
  execFileSync('git', ['init', '-q'], { cwd: alpha });
  await syncRepo(alpha, { accRoot: root });
});

afterEach(() => {
  process.chdir(cwd);
  if (previousHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previousHome;
});

const off = { kind: 'rule' as const, id: 'docs-english', workspaceId: 'alpha', state: 'off' as const };

describe('applySwitchChanges', () => {
  it('rejects a request whose Host is not local, and writes nothing', async () => {
    hostHeader.value = 'evil.example.com';
    const result = await applySwitchChanges([off]);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('127.0.0.1');
    expect(readAllSwitches()).toEqual([]);
  });

  it('writes the batch, then syncs the affected workspace', async () => {
    const result = await applySwitchChanges([off]);
    expect(result).toMatchObject({ ok: true, syncs: [{ workspaceId: 'alpha', ok: true }] });
    expect(readAllSwitches()).toEqual([{ kind: 'rule', artifactId: 'docs-english', workspaceId: 'alpha', state: 'off' }]);
  });

  it('rejects unknown rule, skill and workspace ids', async () => {
    expect((await applySwitchChanges([{ ...off, id: 'nope' }])).message).toContain('Unknown rule nope');
    expect((await applySwitchChanges([{ ...off, kind: 'skill', id: 'nope' }])).message).toContain('Unknown skill nope');
    expect((await applySwitchChanges([{ ...off, workspaceId: 'ghost' }])).message).toContain('Unknown workspace ghost');
    expect(readAllSwitches()).toEqual([]);
  });

  it('rejects malformed input before touching the database', async () => {
    expect((await applySwitchChanges([])).ok).toBe(false);
    expect((await applySwitchChanges([{ ...off, id: 'Not Kebab' }])).ok).toBe(false);
    expect((await applySwitchChanges([{ ...off, state: 'maybe' as never }])).ok).toBe(false);
    expect((await applySwitchChanges([{ ...off, workspaceId: '../etc' }])).ok).toBe(false);
    expect(readAllSwitches()).toEqual([]);
  });

  it('rejects switching a locked rule with a clear message', async () => {
    const result = await applySwitchChanges([{ ...off, id: 'acc-bootstrap' }]);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('acc-bootstrap is locked and always on');
  });

  it('writes nothing when one change in the batch is rejected', async () => {
    const result = await applySwitchChanges([off, { ...off, id: 'acc-bootstrap' }]);
    expect(result.ok).toBe(false);
    expect(result.syncs).toEqual([]);
    expect(readAllSwitches()).toEqual([]);
  });
});

describe('runDoctor', () => {
  it('rejects a non-local Host', async () => {
    hostHeader.value = '10.0.0.5:3737';
    const result = await runDoctor();
    expect(result.ok).toBe(false);
    expect(result.health).toBeNull();
  });

  it('returns the checks', async () => {
    const result = await runDoctor();
    expect(result.health?.checks.some((check) => check.text.startsWith('node '))).toBe(true);
    expect(result.health?.counts.ok).toBeGreaterThan(0);
  });
});

describe('existing actions keep their Host check', () => {
  it('refuses sync and restore from a non-local Host', async () => {
    hostHeader.value = 'evil.example.com';
    expect((await syncWorkspace('alpha')).ok).toBe(false);
    expect((await restoreWorkspace('alpha')).ok).toBe(false);
  });
});

describe('setTelemetryEnabled', () => {
  it('is off by default, turns on and off through the flag file the hooks read', async () => {
    expect(readTelemetryConfig().enabled).toBe(false);
    expect((await setTelemetryEnabled(true)).ok).toBe(true);
    expect(existsSync(path.join(process.env.ACC_HOME!, 'telemetry.on'))).toBe(true);
    expect(readTelemetryConfig().enabled).toBe(true);
    expect((await setTelemetryEnabled(false)).ok).toBe(true);
    expect(existsSync(path.join(process.env.ACC_HOME!, 'telemetry.on'))).toBe(false);
    expect(readTelemetryConfig().enabled).toBe(false);
  });

  it('refuses a non-local Host and changes nothing', async () => {
    hostHeader.value = 'evil.example.com';
    const result = await setTelemetryEnabled(true);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('127.0.0.1');
    expect(readTelemetryConfig().enabled).toBe(false);
  });
});
