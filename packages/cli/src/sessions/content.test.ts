import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { runHook } from '@acc/hooks-runtime';
import { initAcc } from '../commands/engine.js';
import { run } from '../index.js';
import { parseBefore } from './content.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME };

function setup(): { acc: string; repo: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-content-cli-'));
  const acc = path.join(root, 'acc-home');
  const repo = path.join(root, 'repo');
  mkdirSync(path.join(root, 'home'), { recursive: true });
  mkdirSync(repo, { recursive: true });
  process.env.ACC_HOME = acc;
  process.env.HOME = path.join(root, 'home');
  initAcc(process.cwd());
  const db = openDatabase(path.join(acc, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  closeDatabase(db);
  writeFileSync(path.join(acc, 'telemetry.on'), '{"shell":"program+sub"}');
  return { acc, repo };
}

async function cli(args: string[]): Promise<{ out: string; err: string; code: number | undefined }> {
  const write = process.stdout.write.bind(process.stdout);
  const writeErr = process.stderr.write.bind(process.stderr);
  let out = '';
  let err = '';
  process.stdout.write = ((chunk: string | Uint8Array) => ((out += String(chunk)), true)) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => ((err += String(chunk)), true)) as typeof process.stderr.write;
  process.exitCode = undefined;
  try {
    await run(args);
  } finally {
    process.stdout.write = write;
    process.stderr.write = writeErr;
  }
  const code = process.exitCode as number | undefined;
  process.exitCode = undefined;
  return { out, err, code };
}

async function session(acc: string, repo: string, id: string): Promise<void> {
  const env = { ACC_HOME: acc };
  await runHook(['kiro', 'userPromptSubmit'], env, Readable.from([JSON.stringify({ cwd: repo, session_id: id, prompt: 'hello there' })]));
  await runHook(['kiro', 'stop'], env, Readable.from([JSON.stringify({ cwd: repo, session_id: id, assistant_response: 'hi back' })]));
}

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('acc content', () => {
  it('is on by default, can be switched off per workspace, purged, and backed up only when asked', async () => {
    const { acc, repo } = setup();
    expect((await cli(['content', 'status'])).out).toContain('on  app: 0 sessions');
    expect(JSON.parse(readFileSync(path.join(acc, 'content.json'), 'utf8'))).toEqual({ roots: [repo] });

    await session(acc, repo, 's-on');
    expect((await cli(['sessions', 'ingest'])).out).toContain('2 content records in 1 sessions');
    expect((await cli(['content', 'status'])).out).toMatch(/on {2}app: 1 sessions, 2 records/);

    expect((await cli(['content', 'off', '--workspace', 'app'])).out).toContain('content off for app');
    expect(JSON.parse(readFileSync(path.join(acc, 'content.json'), 'utf8'))).toEqual({ roots: [] });
    await session(acc, repo, 's-off');
    const ingested = await cli(['sessions', 'ingest']);
    expect(ingested.out).toContain('2 events');
    expect(ingested.out).not.toContain('content records');
    expect((await cli(['content', 'status'])).out).toMatch(/off app: 1 sessions, 2 records/);
    expect((await cli(['sessions'])).out).toContain('kiro');
    await cli(['content', 'on', '--workspace', 'app']);
    expect(JSON.parse(readFileSync(path.join(acc, 'content.json'), 'utf8'))).toEqual({ roots: [repo] });

    const backup = await cli(['db', 'backup']);
    expect(backup.out).not.toContain('content ');
    const withContent = await cli(['db', 'backup', '--with-content']);
    const copied = /content (.+)\n/.exec(withContent.out)?.[1];
    expect(copied && existsSync(copied)).toBe(true);

    const refused = await cli(['content', 'purge', '--workspace', 'app']);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('--yes');
    expect((await cli(['content', 'purge', '--workspace', 'app', '--before', '2000-01-01', '--yes'])).out).toContain('purged content of 0 sessions');
    expect((await cli(['content', 'purge', '--workspace', 'app', '--yes'])).out).toContain('purged content of 1 sessions (2 records)');
    expect(readdirSync(path.join(acc, 'content'))).toEqual([]);
    expect((await cli(['sessions', 'prune', '--all', '--yes'])).out).toContain('content of 0 sessions');
  });

  it('parses --before', () => {
    expect(parseBefore('2026-11-01')).toBe(new Date('2026-11-01T00:00:00').toISOString());
    expect(() => parseBefore('soon')).toThrow('--before');
    expect(parseBefore(undefined)).toBeUndefined();
  });
});

describe('acc sync --if-registered', () => {
  it('does not register a folder the owner never added', async () => {
    const { acc } = setup();
    const scratch = mkdtempSync(path.join(tmpdir(), 'acc-scratch-'));
    expect((await cli(['sync', scratch, '--if-registered'])).out).toContain('skipped');
    const db = openDatabase(path.join(acc, 'acc.db'));
    const rows = db.$sqlite.prepare('SELECT id FROM workspaces').all() as { id: string }[];
    closeDatabase(db);
    expect(rows.map((row) => row.id)).toEqual(['app']);
  });
});
