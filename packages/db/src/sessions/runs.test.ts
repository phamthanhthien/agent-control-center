import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeDatabase, finishSmartRun, getSmartRun, insertSmartRun, listSmartRuns, openDatabase, updateSmartRun } from '../index.js';

const open = () => openDatabase(path.join(mkdtempSync(path.join(tmpdir(), 'acc-runs-')), 'acc.db'));

describe('session_runs', () => {
  it('records a run from start to finish', () => {
    const db = open();
    try {
      const run = insertSmartRun(db, {
        sessionId: 's1',
        commandId: 'test',
        cmd: 'pnpm test',
        cwd: '/w',
        logPath: '/l/1.log',
        pid: 42,
        port: null,
        requestedBy: 'user',
        now: 1000,
      });
      expect(run.status).toBe('running');
      expect(run.exitCode).toBeNull();
      updateSmartRun(db, run.id, { url: 'http://127.0.0.1:3460', port: 3460 });
      finishSmartRun(db, run.id, { status: 'failed', exitCode: 1, signal: null, now: 3000 });
      const done = getSmartRun(db, run.id)!;
      expect(done).toMatchObject({ status: 'failed', exitCode: 1, url: 'http://127.0.0.1:3460', port: 3460, cmd: 'pnpm test', requestedBy: 'user' });
      expect(Date.parse(done.endedAt!) - Date.parse(done.startedAt)).toBe(2000);
    } finally {
      closeDatabase(db);
    }
  });

  it('lists the newest runs of one session first and ignores other sessions', () => {
    const db = open();
    try {
      const a = insertSmartRun(db, {
        sessionId: 's1',
        commandId: 'lint',
        cmd: 'a',
        cwd: '/w',
        logPath: '/a',
        pid: 1,
        port: null,
        requestedBy: 'user',
        now: 1000,
      });
      const b = insertSmartRun(db, {
        sessionId: 's1',
        commandId: 'build',
        cmd: 'b',
        cwd: '/w',
        logPath: '/b',
        pid: 2,
        port: null,
        requestedBy: 'agent',
        now: 2000,
      });
      insertSmartRun(db, { sessionId: 's2', commandId: 'x', cmd: 'x', cwd: '/w', logPath: '/x', pid: 3, port: null, requestedBy: 'user', now: 3000 });
      expect(listSmartRuns(db, 's1').map((r) => r.id)).toEqual([b.id, a.id]);
      expect(listSmartRuns(db, 's1', 1)).toHaveLength(1);
    } finally {
      closeDatabase(db);
    }
  });

  it('does not overwrite a finished run', () => {
    const db = open();
    try {
      const run = insertSmartRun(db, {
        sessionId: 's1',
        commandId: 'test',
        cmd: 't',
        cwd: '/w',
        logPath: '/l',
        pid: 1,
        port: null,
        requestedBy: 'user',
        now: 1000,
      });
      finishSmartRun(db, run.id, { status: 'stopped', exitCode: null, signal: 'SIGTERM', now: 2000 });
      finishSmartRun(db, run.id, { status: 'passed', exitCode: 0, signal: null, now: 3000 });
      expect(getSmartRun(db, run.id)).toMatchObject({ status: 'stopped', signal: 'SIGTERM' });
    } finally {
      closeDatabase(db);
    }
  });
});
