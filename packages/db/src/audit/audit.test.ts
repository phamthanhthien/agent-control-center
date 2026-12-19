import type { Finding } from '@acc/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { attributeCorrections } from '../corrections/attribute.js';
import { addCorrection, listCorrections } from '../corrections/store.js';
import { mergeWorkspace } from '../registry/merge.js';
import { FindingNotFoundError, dismissFinding, listFindings, rulesNeedingAudit, saveFindings } from './store.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-19T09:00:00.000Z');

let db: AccDatabase;

beforeEach(() => {
  db = openDatabase(':memory:');
});

afterEach(() => {
  closeDatabase(db);
});

function finding(statementId: string, over: Partial<Finding> = {}): Finding {
  return {
    statementId,
    ruleId: statementId.split('#')[0]!,
    workspaceId: 'app',
    text: `text of ${statementId}`,
    verdict: 'enforceable',
    suggestions: [{ kind: 'lint', title: 'no-console: error', file: 'eslint.config.mjs', snippet: 'x', verify: 'pnpm lint' }],
    basis: ['catalog: no-console'],
    corrections: 0,
    source: 'catalog',
    confidence: 0.7,
    ...over,
  };
}

const run = (findings: Finding[], over: Partial<Parameters<typeof saveFindings>[1]> = {}) =>
  saveFindings(db, { workspaceId: 'app', findings, factsHash: 'h1', scope: 'all', now: NOW, ...over });

const statusOf = (statementId: string, workspace = 'app') =>
  (
    db.$sqlite.prepare('SELECT status FROM rule_audit_findings WHERE statement_id = ? AND workspace_id = ?').get(statementId, workspace) as
      { status: string } | undefined
  )?.status;

describe('rule_audit_findings table', () => {
  it('is created by openDatabase with the columns, the status check and the key of the design', () => {
    const columns = (db.$sqlite.prepare('PRAGMA table_info(rule_audit_findings)').all() as { name: string; pk: number }[]).map((column) => column.name);
    expect(columns).toEqual(['statement_id', 'workspace_id', 'rule_id', 'verdict', 'finding_json', 'status', 'facts_hash', 'updated_at']);
    expect(() => db.$sqlite.prepare("INSERT INTO rule_audit_findings VALUES ('r#1', 'w', 'r', 'prose', '{}', 'weird', 'h', 'now')").run()).toThrow();
    db.$sqlite.prepare("INSERT INTO rule_audit_findings VALUES ('r#1', 'w', 'r', 'prose', '{}', 'open', 'h', 'now')").run();
    expect(() => db.$sqlite.prepare("INSERT INTO rule_audit_findings VALUES ('r#1', 'w', 'r', 'prose', '{}', 'open', 'h', 'now')").run()).toThrow();
    db.$sqlite.prepare("INSERT INTO rule_audit_findings VALUES ('r#1', '', 'r', 'prose', '{}', 'open', 'h', 'now')").run();
  });
});

describe('saveFindings', () => {
  it('stores findings as open and reads them back with the finding intact', () => {
    const result = run([finding('a#1'), finding('a#2', { verdict: 'prose', suggestions: [], confidence: 0 })]);
    expect(result).toEqual({ added: 2, updated: 0, keptDismissed: 0, done: 0, removed: 0 });
    const stored = listFindings(db, { workspaceId: 'app' });
    expect(stored.map((item) => [item.finding.statementId, item.status, item.factsHash, item.updatedAt])).toEqual([
      ['a#1', 'open', 'h1', new Date(NOW).toISOString()],
      ['a#2', 'open', 'h1', new Date(NOW).toISOString()],
    ]);
    expect(stored[0]!.finding).toEqual(finding('a#1'));
  });

  it('replaces open findings on a re-run and removes the ones whose statement is gone', () => {
    run([finding('a#1'), finding('a#2')]);
    const again = run([finding('a#1', { verdict: 'enforced', suggestions: [] }), finding('a#3')], { now: NOW + DAY });
    expect(again).toEqual({ added: 1, updated: 1, keptDismissed: 0, done: 0, removed: 1 });
    expect(listFindings(db).map((item) => [item.finding.statementId, item.finding.verdict])).toEqual([
      ['a#1', 'enforced'],
      ['a#3', 'enforceable'],
    ]);
  });

  it('keeps a dismissed finding while the facts hash is the same, and reopens it when the facts change', () => {
    run([finding('a#1')]);
    dismissFinding(db, 'a#1', 'app');
    const same = run([finding('a#1', { corrections: 5 })], { now: NOW + DAY });
    expect(same.keptDismissed).toBe(1);
    expect(statusOf('a#1')).toBe('dismissed');
    expect(listFindings(db)[0]!.finding.corrections).toBe(0);
    expect(listFindings(db)[0]!.updatedAt).toBe(new Date(NOW + DAY).toISOString());
    const changed = run([finding('a#1')], { factsHash: 'h2', now: NOW + 2 * DAY });
    expect(changed.updated).toBe(1);
    expect(statusOf('a#1')).toBe('open');
  });

  it('moves accepted to done when the check is found, and keeps it accepted otherwise', () => {
    run([finding('a#1'), finding('a#2')]);
    db.$sqlite.prepare("UPDATE rule_audit_findings SET status = 'accepted'").run();
    const result = run([finding('a#1', { verdict: 'enforced', suggestions: [] }), finding('a#2')]);
    expect(result).toMatchObject({ done: 1, updated: 1 });
    expect(statusOf('a#1')).toBe('done');
    expect(statusOf('a#2')).toBe('accepted');
  });

  it('keeps done while enforced and reopens it when the check has gone', () => {
    run([finding('a#1', { verdict: 'enforced', suggestions: [] })]);
    db.$sqlite.prepare("UPDATE rule_audit_findings SET status = 'done'").run();
    run([finding('a#1', { verdict: 'enforced', suggestions: [] })]);
    expect(statusOf('a#1')).toBe('done');
    run([finding('a#1')]);
    expect(statusOf('a#1')).toBe('open');
  });

  it('keeps workspaces apart, with the global audit under the empty key', () => {
    run([finding('a#1')]);
    run([finding('a#1', { workspaceId: 'other' })], { workspaceId: 'other' });
    run([finding('a#1', { workspaceId: null })], { workspaceId: null });
    expect(listFindings(db).map((item) => item.workspaceKey)).toEqual(['', 'app', 'other']);
    run([], { workspaceId: 'other' });
    expect(listFindings(db).map((item) => item.workspaceKey)).toEqual(['', 'app']);
    expect(listFindings(db, { workspaceId: null }).map((item) => item.finding.workspaceId)).toEqual([null]);
  });

  it('removes stale findings only for the rules of a partial run', () => {
    run([finding('a#1'), finding('b#1')]);
    run([], { scope: ['a'] });
    expect(listFindings(db).map((item) => item.finding.statementId)).toEqual(['b#1']);
  });

  it('skips rows it cannot read when listing, and filters by rule and status', () => {
    run([finding('a#1'), finding('b#1')]);
    db.$sqlite.prepare("UPDATE rule_audit_findings SET finding_json = 'nope' WHERE statement_id = 'b#1'").run();
    expect(listFindings(db).map((item) => item.finding.statementId)).toEqual(['a#1']);
    expect(listFindings(db, { ruleId: 'b' })).toEqual([]);
    expect(listFindings(db, { status: 'dismissed' })).toEqual([]);
    expect(listFindings(db, { status: 'open', ruleId: 'a' })).toHaveLength(1);
  });
});

describe('dismissFinding', () => {
  it('dismisses in the named workspace, and finds the only workspace that has the statement', () => {
    run([finding('a#1'), finding('a#2')]);
    expect(dismissFinding(db, 'a#1', 'app')).toBe('app');
    expect(dismissFinding(db, 'a#2')).toBe('app');
    expect(statusOf('a#2')).toBe('dismissed');
  });

  it('asks for a workspace when several have the statement, and fails for an unknown statement', () => {
    run([finding('a#1')]);
    run([finding('a#1')], { workspaceId: 'other' });
    expect(() => dismissFinding(db, 'a#1')).toThrow(/pass --workspace/);
    expect(dismissFinding(db, 'a#1', 'other')).toBe('other');
    expect(() => dismissFinding(db, 'zzz#9', 'app')).toThrow(FindingNotFoundError);
    expect(() => dismissFinding(db, 'zzz#9')).toThrow(/Run acc rules audit first/);
    expect(() => dismissFinding(db, 'a#1', null)).toThrow(/No audit finding/);
  });
});

describe('rulesNeedingAudit', () => {
  function correct(ruleId: string | null, workspaceId: string | null, ago: number): void {
    addCorrection(db, { workspaceId, ruleId, wrong: 'w', right: 'r', method: 'tool', now: NOW - ago });
  }

  it('lists rules corrected 3 times in 30 days with no audit since, most corrected first', () => {
    for (const ago of [DAY, 2 * DAY, 3 * DAY]) correct('line-endings', 'app', ago);
    for (const ago of [DAY, 2 * DAY, 3 * DAY, 4 * DAY]) correct('commit-rules', 'app', ago);
    for (const ago of [DAY, 2 * DAY]) correct('few', 'app', ago);
    for (const ago of [31 * DAY, 32 * DAY, 33 * DAY]) correct('old', 'app', ago);
    correct(null, 'app', DAY);
    expect(rulesNeedingAudit(db, { now: NOW })).toEqual([
      { workspaceId: 'app', ruleId: 'commit-rules', count: 4, lastAt: new Date(NOW - DAY).toISOString() },
      { workspaceId: 'app', ruleId: 'line-endings', count: 3, lastAt: new Date(NOW - DAY).toISOString() },
    ]);
    expect(rulesNeedingAudit(db, { now: NOW, min: 4 }).map((item) => item.ruleId)).toEqual(['commit-rules']);
    expect(rulesNeedingAudit(db, { now: NOW, min: 2, days: 2 }).map((item) => item.ruleId)).toEqual(['commit-rules', 'few', 'line-endings']);
  });

  it('stops listing a rule once the workspace or the global audit has seen it after its last correction', () => {
    for (const ago of [DAY, 2 * DAY, 3 * DAY]) correct('line-endings', 'app', ago);
    for (const ago of [DAY, 2 * DAY, 3 * DAY]) correct('commit-rules', 'app', ago);
    run([finding('line-endings#1', { ruleId: 'line-endings' })], { now: NOW - DAY / 2 });
    run([finding('commit-rules#1', { ruleId: 'commit-rules' })], { workspaceId: null, now: NOW - DAY / 2 });
    expect(rulesNeedingAudit(db, { now: NOW })).toEqual([]);
    // An audit of another workspace, or one before the latest correction, does not count.
    run([finding('line-endings#1', { ruleId: 'line-endings' })], { workspaceId: 'other', now: NOW });
    run([finding('line-endings#1', { ruleId: 'line-endings' })], { now: NOW - 2 * DAY });
    expect(rulesNeedingAudit(db, { now: NOW }).map((item) => item.ruleId)).toEqual(['line-endings']);
  });

  it('counts corrections without a workspace on their own', () => {
    for (const ago of [DAY, 2 * DAY, 3 * DAY]) correct('line-endings', null, ago);
    expect(rulesNeedingAudit(db, { now: NOW })).toMatchObject([{ workspaceId: null, ruleId: 'line-endings', count: 3 }]);
  });
});

describe('attributeCorrections', () => {
  const statements = new Map([
    [
      'line-endings',
      [
        { id: 'line-endings#aaa', text: 'Always write LF line endings in files.' },
        { id: 'line-endings#bbb', text: 'Hash text after converting CRLF to LF.' },
      ],
    ],
    ['single', [{ id: 'single#ccc', text: 'Keep it short.' }]],
  ]);

  let tick = 0;
  function add(ruleId: string | null, wrong: string, right: string, statementId?: string) {
    tick += 1;
    addCorrection(db, { ruleId, statementId, wrong, right, method: 'tool', now: NOW + tick * 1000 });
  }

  it('picks the statement whose words cover the correction, and leaves a vague one without a statement', () => {
    add('line-endings', 'wrote CRLF line endings', 'write LF line endings');
    add('line-endings', 'forgot to hash', 'hash text after converting CRLF');
    add('line-endings', 'was rude', 'be polite');
    const result = attributeCorrections(listCorrections(db).reverse(), statements);
    expect(result.map((item) => item.statementId)).toEqual(['line-endings#aaa', 'line-endings#bbb', null]);
    expect(result.every((item) => item.ruleId === 'line-endings')).toBe(true);
  });

  it('gives a rule with one statement all its corrections, trusts a given statement id and skips other rules', () => {
    add('single', 'x', 'y');
    add('line-endings', 'x', 'y', 'line-endings#bbb');
    add('line-endings', 'x', 'y', 'line-endings#gone');
    add('elsewhere', 'x', 'y');
    add(null, 'x', 'y');
    const result = attributeCorrections(listCorrections(db).reverse(), statements);
    expect(result.map((item) => [item.ruleId, item.statementId])).toEqual([
      ['single', 'single#ccc'],
      ['line-endings', 'line-endings#bbb'],
      ['line-endings', null],
    ]);
  });
});

describe('workspace merge', () => {
  it('leaves findings of the source workspace where they are: derived data, rebuilt by the next audit of the target', () => {
    for (const id of ['old', 'new'])
      db.$sqlite
        .prepare(
          "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
        )
        .run(id, `/work/${id}`);
    run([finding('a#1')], { workspaceId: 'old' });
    mergeWorkspace(db, 'old', 'new');
    expect(listFindings(db, { workspaceId: 'new' })).toEqual([]);
    expect(listFindings(db, { workspaceId: 'old' })).toHaveLength(1);
  });
});
