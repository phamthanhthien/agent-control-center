import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { ingestMode, refreshForRead } from './request-ingest';
import { readSessionsPage } from './sessions';
import { readInsightsPage } from './usage';

const ingestNow = vi.hoisted(() => vi.fn());
vi.mock('@acc/cli', () => ({ ingestNow }));

const saved = { home: process.env.ACC_HOME, mode: process.env.ACC_INGEST_MODE };
let home = '';

beforeEach(() => {
  ingestNow.mockReset();
  home = mkdtempSync(path.join(tmpdir(), 'acc-request-ingest-'));
  process.env.ACC_HOME = home;
  delete process.env.ACC_INGEST_MODE;
});

afterEach(() => {
  if (saved.home === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.home;
  if (saved.mode === undefined) delete process.env.ACC_INGEST_MODE;
  else process.env.ACC_INGEST_MODE = saved.mode;
});

describe('request-path ingest', () => {
  it('defaults to direct and accepts only the exact value server', () => {
    expect(ingestMode({})).toBe('direct');
    expect(ingestMode({ ACC_INGEST_MODE: 'Server' })).toBe('direct');
    expect(ingestMode({ ACC_INGEST_MODE: 'server' })).toBe('server');
  });

  it('ingests in direct mode and swallows a failing ingest', () => {
    const ingest = vi.fn(() => {
      throw new Error('locked');
    });
    expect(refreshForRead(ingest, {})).toBeUndefined();
    expect(ingest).toHaveBeenCalledTimes(1);
  });

  it('neither ingests nor scans the spool in server mode', () => {
    mkdirSync(path.join(home, 'spool'));
    writeFileSync(path.join(home, 'spool', 'x.ndjson'), 'abc');
    const ingest = vi.fn();
    expect(refreshForRead(ingest, { ACC_HOME: home, ACC_INGEST_MODE: 'server' })).toBeUndefined();
    expect(ingest).not.toHaveBeenCalled();
  });

  it('serves the sessions page without ingesting in server mode and ingests in direct mode', async () => {
    await readSessionsPage();
    expect(ingestNow).toHaveBeenCalledTimes(1);
    process.env.ACC_INGEST_MODE = 'server';
    await readSessionsPage();
    expect(ingestNow).toHaveBeenCalledTimes(1);
  });

  it('gives the same Insights page in both modes for the same database', async () => {
    const db = openDatabase(path.join(home, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, turns, tool_calls) VALUES ('a', 'kiro', 'a', 'app', 'm1', ?, ?, 'ended', 3, 1)"
      )
      .run(new Date().toISOString(), new Date().toISOString());
    closeDatabase(db);
    const direct = await readInsightsPage();
    expect(ingestNow).toHaveBeenCalledTimes(1);
    process.env.ACC_INGEST_MODE = 'server';
    const server = await readInsightsPage();
    expect(ingestNow).toHaveBeenCalledTimes(1);
    expect(server).toEqual(direct);
    expect(direct.state).toBe('data');
  });
});
