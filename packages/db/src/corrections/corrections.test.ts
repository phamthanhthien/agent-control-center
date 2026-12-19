import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { pruneTelemetry } from '../sessions/prune.js';
import { mergeWorkspace } from '../registry/merge.js';
import { RULE_MATCH_MIN, correctionKeywords, scoreRuleText } from './match.js';
import {
  CORRECTION_PATHS_MAX,
  CORRECTION_TEXT_MAX,
  CorrectionError,
  addCorrection,
  cleanCorrectionText,
  countCorrectionsByRule,
  listCorrections,
} from './store.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-18T09:00:00.000Z');
const FAKE_TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;

let db: AccDatabase;

beforeEach(() => {
  db = openDatabase(':memory:');
});

afterEach(() => {
  closeDatabase(db);
});

describe('rule_corrections table', () => {
  it('is created by openDatabase with the columns, the method check and the rule index of the design', () => {
    const columns = (db.$sqlite.prepare('PRAGMA table_info(rule_corrections)').all() as { name: string }[]).map((column) => column.name);
    expect(columns).toEqual(['id', 'workspace_id', 'session_id', 'rule_id', 'statement_id', 'wrong', 'right', 'paths_json', 'method', 'created_at']);
    expect(() =>
      db.$sqlite.prepare("INSERT INTO rule_corrections (id, wrong, \"right\", method, created_at) VALUES ('x', 'a', 'b', 'other', 'now')").run()
    ).toThrow(/CHECK/);
    const index = db.$sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'rule_corrections_rule'").get();
    expect(index).toBeTruthy();
  });

  it('keeps its rows when the database is opened again', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-corrections-'));
    try {
      const file = path.join(dir, 'acc.db');
      const first = openDatabase(file);
      addCorrection(first, { wrong: 'a', right: 'b', method: 'tool', now: NOW });
      closeDatabase(first);
      const second = openDatabase(file);
      expect(listCorrections(second).map((item) => item.right)).toEqual(['b']);
      closeDatabase(second);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('addCorrection', () => {
  it('stores both sides, the rule, the paths and the method, and reads them back newest first', () => {
    const first = addCorrection(db, {
      workspaceId: 'repo-a',
      sessionId: 's1',
      ruleId: 'line-endings',
      wrong: 'wrote CRLF',
      right: 'write LF',
      paths: ['a.ts', 'b.ts'],
      method: 'tool',
      now: NOW,
    });
    const second = addCorrection(db, { workspaceId: 'repo-a', wrong: '', right: 'use pnpm', method: 'detected', now: NOW + 1000 });
    expect(first).toMatchObject({ workspaceId: 'repo-a', sessionId: 's1', ruleId: 'line-endings', statementId: null, paths: ['a.ts', 'b.ts'], method: 'tool' });
    expect(first.createdAt).toBe(new Date(NOW).toISOString());
    expect(listCorrections(db).map((item) => item.id)).toEqual([second.id, first.id]);
    expect(listCorrections(db)[1]).toEqual(first);
    expect(listCorrections(db)[0]).toMatchObject({ wrong: '', right: 'use pnpm', paths: [], sessionId: null, ruleId: null });
  });

  it('removes <private> blocks and secrets, collapses spaces and cuts at 300 characters', () => {
    const stored = addCorrection(db, {
      wrong: `leaked ${FAKE_TOKEN}   and <private>hunter2hunter2</private> more`,
      right: `${'word '.repeat(100)}`,
      paths: [`/tmp/${FAKE_TOKEN}`],
      method: 'tool',
    });
    expect(JSON.stringify(stored)).not.toContain(FAKE_TOKEN);
    expect(stored.wrong).not.toContain('hunter2');
    expect(stored.wrong).toMatch(/^leaked .* and more$/);
    expect(stored.right.length).toBeLessThanOrEqual(CORRECTION_TEXT_MAX);
    expect(stored.right.endsWith('…')).toBe(true);
    expect(cleanCorrectionText('  a \n\t b  ')).toBe('a b');
  });

  it('keeps at most ten distinct paths', () => {
    const paths = Array.from({ length: 15 }, (_, index) => `src/file-${index}.ts`).concat('src/file-0.ts');
    expect(addCorrection(db, { wrong: 'a', right: 'b', paths, method: 'prompt' }).paths).toHaveLength(CORRECTION_PATHS_MAX);
  });

  it('rejects an empty right side, an unknown method and keeps nothing', () => {
    expect(() => addCorrection(db, { wrong: 'a', right: '  <private>x</private> ', method: 'tool' })).toThrow(CorrectionError);
    expect(() => addCorrection(db, { wrong: 'a', right: 'b', method: 'guess' as never })).toThrow(/Unknown correction method/);
    expect(listCorrections(db)).toEqual([]);
  });
});

describe('listCorrections and countCorrectionsByRule', () => {
  beforeEach(() => {
    addCorrection(db, { workspaceId: 'a', ruleId: 'r1', wrong: 'w1', right: 'x1', method: 'tool', now: NOW - 40 * DAY });
    addCorrection(db, { workspaceId: 'a', ruleId: 'r1', wrong: 'w2', right: 'x2', method: 'tool', now: NOW - 2 * DAY });
    addCorrection(db, { workspaceId: 'a', ruleId: 'r2', wrong: 'w3', right: 'x3', method: 'prompt', now: NOW - 1 * DAY });
    addCorrection(db, { workspaceId: 'b', ruleId: 'r1', wrong: 'w4', right: 'x4', method: 'detected', now: NOW });
    addCorrection(db, { workspaceId: 'b', wrong: 'w5', right: 'x5', method: 'detected', now: NOW });
  });

  it('filters by workspace, rule and time', () => {
    expect(listCorrections(db, { workspaceId: 'a' }).map((item) => item.wrong)).toEqual(['w3', 'w2', 'w1']);
    expect(listCorrections(db, { ruleId: 'r1' }).map((item) => item.wrong)).toEqual(['w4', 'w2', 'w1']);
    expect(listCorrections(db, { workspaceId: 'a', ruleId: 'r1', since: new Date(NOW - 30 * DAY).toISOString() }).map((item) => item.wrong)).toEqual(['w2']);
    expect(listCorrections(db, { limit: 2 })).toHaveLength(2);
  });

  it('counts per rule, most corrected first, with a row for corrections without a rule', () => {
    expect(countCorrectionsByRule(db)).toEqual([
      { ruleId: 'r1', count: 3, lastAt: new Date(NOW).toISOString() },
      { ruleId: null, count: 1, lastAt: new Date(NOW).toISOString() },
      { ruleId: 'r2', count: 1, lastAt: new Date(NOW - DAY).toISOString() },
    ]);
    expect(countCorrectionsByRule(db, { workspaceId: 'a', since: new Date(NOW - 30 * DAY).toISOString() }).map((row) => [row.ruleId, row.count])).toEqual([
      ['r2', 1],
      ['r1', 1],
    ]);
  });
});

describe('retention and merge', () => {
  it('prunes corrections with the telemetry window and keeps newer ones', () => {
    addCorrection(db, { wrong: 'old', right: 'old', method: 'tool', now: NOW - 200 * DAY });
    addCorrection(db, { wrong: 'new', right: 'new', method: 'tool', now: NOW - 10 * DAY });
    pruneTelemetry(db, { now: NOW });
    expect(listCorrections(db).map((item) => item.wrong)).toEqual(['new']);
    pruneTelemetry(db, { all: true });
    expect(listCorrections(db)).toEqual([]);
  });

  it('moves the corrections of a merged workspace to the target', () => {
    for (const id of ['old', 'new'])
      db.$sqlite
        .prepare(
          "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
        )
        .run(id, `/work/${id}`);
    addCorrection(db, { workspaceId: 'old', wrong: 'a', right: 'b', method: 'tool' });
    addCorrection(db, { workspaceId: 'new', wrong: 'c', right: 'd', method: 'tool' });
    mergeWorkspace(db, 'old', 'new');
    expect(listCorrections(db, { workspaceId: 'old' })).toEqual([]);
    expect(listCorrections(db, { workspaceId: 'new' })).toHaveLength(2);
  });
});

describe('matching a correction to a rule', () => {
  it('keeps folded words of three letters or more without filler words', () => {
    expect(correctionKeywords('Wrote CRLF line endings, should use LF instead')).toEqual(['wrote', 'crlf', 'line', 'endings']);
    expect(correctionKeywords('Sửa lại xuống dòng bằng LF')).toEqual(['sua', 'lai', 'xuong', 'dong', 'bang']);
    expect(correctionKeywords('')).toEqual([]);
  });

  it('scores the share of the words that the rule contains', () => {
    const rule = 'Always write LF line endings. Hash files after converting CRLF to LF.';
    expect(scoreRuleText(['crlf', 'line', 'endings'], rule)).toBe(1);
    expect(scoreRuleText(['crlf', 'line', 'pnpm', 'npm'], rule)).toBe(0.5);
    expect(scoreRuleText(['pnpm'], rule)).toBe(0);
    expect(scoreRuleText([], rule)).toBe(0);
    expect(RULE_MATCH_MIN).toBe(0.5);
  });
});
