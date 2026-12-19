import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addCorrection, closeDatabase, openDatabase } from '@acc/db';
import { parseArgs } from '../args.js';
import { run } from '../index.js';
import { formatCorrections, rulesCorrections, rulesCorrectionsCommand } from './rules-corrections.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-18T09:00:00.000Z');
const VALUE_FLAGS = ['workspace', 'rule', 'since', 'limit'];
const args = (...argv: string[]) => parseArgs(argv, VALUE_FLAGS);

let home: string;
let previousHome: string | undefined;

beforeEach(() => {
  previousHome = process.env.ACC_HOME;
  home = mkdtempSync(path.join(tmpdir(), 'acc-cli-corrections-'));
  process.env.ACC_HOME = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

function seed(): void {
  const db = openDatabase(path.join(home, 'acc.db'));
  addCorrection(db, { workspaceId: 'app', ruleId: 'line-endings', wrong: 'wrote CRLF', right: 'write LF', method: 'tool', now: NOW - 40 * DAY });
  addCorrection(db, { workspaceId: 'app', ruleId: 'line-endings', wrong: 'CRLF again', right: 'LF please', method: 'prompt', now: NOW - 2 * DAY });
  addCorrection(db, { workspaceId: 'other', ruleId: 'commit-rules', wrong: 'lowercase subject', right: 'Sentence case', method: 'tool', now: NOW - DAY });
  addCorrection(db, { workspaceId: 'app', wrong: '', right: 'use pnpm', method: 'detected', now: NOW });
  closeDatabase(db);
}

describe('acc rules corrections', () => {
  it('says so when there is no database or no correction, and creates no database', () => {
    expect(rulesCorrections({}, home)).toEqual({ corrections: [], byRule: [] });
    expect(rulesCorrectionsCommand(args(), home)).toContain('No corrections yet');
    expect(rulesCorrectionsCommand(args('--json'), home)).toBe(JSON.stringify({ corrections: [], byRule: [] }, null, 2));
    seed();
    expect(rulesCorrectionsCommand(args('--workspace', 'nobody'), home)).toContain('No corrections yet');
  });

  it('lists corrections newest first with a count per rule', () => {
    seed();
    const text = rulesCorrectionsCommand(args(), home);
    const lines = text.split('\n');
    expect(lines[0]).toBe('4 corrections');
    expect(lines.slice(1, 4)).toEqual(['  line-endings: 2, last 2026-12-16', '  (no rule matched): 1, last 2026-12-18', '  commit-rules: 1, last 2026-12-17']);
    const rows = lines.slice(5);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain('use pnpm');
    expect(rows[0]).toContain('detected');
    expect(rows[0]).not.toContain('->');
    expect(rows[1]).toContain('[other / commit-rules] lowercase subject -> Sentence case');
    expect(rows[3]).toContain('[app / line-endings] wrote CRLF -> write LF');
  });

  it('filters by workspace, rule and age, and limits the rows', () => {
    seed();
    const since = rulesCorrections({ workspace: 'app', since: '30d', now: NOW }, home);
    expect(since.corrections.map((item) => item.right)).toEqual(['use pnpm', 'LF please']);
    expect(since.byRule).toEqual([
      { ruleId: null, count: 1, lastAt: new Date(NOW).toISOString() },
      { ruleId: 'line-endings', count: 1, lastAt: new Date(NOW - 2 * DAY).toISOString() },
    ]);
    const rule = rulesCorrections({ rule: 'line-endings' }, home);
    expect(rule.corrections).toHaveLength(2);
    expect(rule.byRule.map((row) => row.ruleId)).toEqual(['line-endings']);
    expect(rulesCorrections({ limit: 1 }, home).corrections).toHaveLength(1);
    expect(rulesCorrectionsCommand(args('--limit', '1', '--json'), home)).toContain('"corrections"');
  });

  it('rejects a bad --since and a bad --limit with a message', () => {
    seed();
    expect(() => rulesCorrectionsCommand(args('--since', 'soon'), home)).toThrow(/--since expects/);
    expect(() => rulesCorrectionsCommand(args('--limit', '0'), home)).toThrow(/--limit expects/);
  });

  it('is reachable as `acc rules corrections` and reads the ACC_HOME it is given', async () => {
    seed();
    const written: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => (written.push(String(chunk)), true)) as typeof process.stdout.write;
    try {
      await run(['rules', 'corrections', '--rule', 'commit-rules', '--json']);
    } finally {
      process.stdout.write = original;
    }
    const parsed = JSON.parse(written.join('')) as { corrections: { right: string }[] };
    expect(parsed.corrections.map((item) => item.right)).toEqual(['Sentence case']);
  });

  it('formats a single correction in the singular', () => {
    const report = rulesCorrections({}, home);
    expect(formatCorrections(report)).toContain('No corrections yet');
    seed();
    const one = rulesCorrections({ rule: 'commit-rules' }, home);
    expect(formatCorrections(one).split('\n')[0]).toBe('1 correction');
  });
});
