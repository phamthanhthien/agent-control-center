import { existsSync } from 'node:fs';
import path from 'node:path';
import { closeDatabase, countCorrectionsByRule, listCorrections, openDatabase, type Correction, type CorrectionCount } from '@acc/db';
import { flagValues, type ParsedArgs } from '../args.js';
import { parseSince } from '../sessions/sessionsView.js';
import { accHome } from './engine.js';

/*
 * `acc rules corrections` (docs/design/rules-audit.md §4.1): the corrections people made to agents, from `rule_corrections`.
 * Reads acc.db only; nothing is written.
 */

export interface CorrectionsReport {
  corrections: Correction[];
  byRule: CorrectionCount[];
}

export interface CorrectionsOptions {
  workspace?: string;
  rule?: string;
  /** `7d`, `12h`, `2w`, `30m` or an ISO date. */
  since?: string;
  limit?: number;
  now?: number;
}

/** Corrections that match the filters, newest first, with the count per rule. An ACC home without a database has none. */
export function rulesCorrections(options: CorrectionsOptions = {}, home: string = accHome()): CorrectionsReport {
  const file = path.join(home, 'acc.db');
  if (!existsSync(file)) return { corrections: [], byRule: [] };
  const filter = {
    workspaceId: options.workspace,
    ruleId: options.rule,
    since: options.since ? parseSince(options.since, options.now) : undefined,
  };
  const db = openDatabase(file);
  try {
    return {
      corrections: listCorrections(db, { ...filter, limit: options.limit ?? 50 }),
      byRule: countCorrectionsByRule(db, { workspaceId: filter.workspaceId, since: filter.since }).filter(
        (row) => !options.rule || row.ruleId === options.rule
      ),
    };
  } finally {
    closeDatabase(db);
  }
}

function clip(text: string, max = 100): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** One line per rule with its count, then one line per correction. */
export function formatCorrections(report: CorrectionsReport): string {
  if (report.corrections.length === 0) return 'No corrections yet. Tell an agent /correct when it breaks a rule.';
  const total = report.byRule.reduce((sum, row) => sum + row.count, 0);
  const lines = [`${total} correction${total === 1 ? '' : 's'}`];
  for (const row of report.byRule) lines.push(`  ${row.ruleId ?? '(no rule matched)'}: ${row.count}, last ${row.lastAt.slice(0, 10)}`);
  lines.push('');
  for (const item of report.corrections) {
    const where = [item.workspaceId, item.ruleId].filter(Boolean).join(' / ');
    const text = item.wrong ? `${clip(item.wrong)} -> ${clip(item.right)}` : clip(item.right);
    lines.push(`${item.createdAt.slice(0, 16).replace('T', ' ')}  ${item.method.padEnd(8)} ${where ? `[${where}] ` : ''}${text}`);
  }
  return lines.join('\n');
}

function numberFlag(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`--${name} expects a whole number of 1 or more, got "${value}"`);
  return parsed;
}

/** Text printed by `acc rules corrections` for parsed arguments. */
export function rulesCorrectionsCommand(parsed: ParsedArgs, home: string = accHome()): string {
  const report = rulesCorrections(
    {
      workspace: flagValues(parsed, 'workspace')[0],
      rule: flagValues(parsed, 'rule')[0],
      since: flagValues(parsed, 'since')[0],
      limit: numberFlag(flagValues(parsed, 'limit')[0], 'limit'),
    },
    home
  );
  return parsed.flags.json === true ? JSON.stringify(report, null, 2) : formatCorrections(report);
}
