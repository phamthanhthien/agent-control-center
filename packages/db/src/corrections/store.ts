import { replacePrivateBlocks } from '@acc/core';
import { redactText } from '@acc/hooks-runtime';
import type { AccDatabase } from '../client.js';
import { ulid } from '../ids.js';

/*
 * Corrections of a rule, stored in `rule_corrections` (docs/design/rules-audit.md §2). The text goes through the same
 * cleaning as a memory before it is stored: `<private>` blocks removed, secrets redacted, whitespace collapsed.
 */

export const CORRECTION_METHODS = ['tool', 'prompt', 'detected'] as const;
export type CorrectionMethod = (typeof CORRECTION_METHODS)[number];

/** One side of a correction ("what you did" or "what is right") is a sentence of at most this many characters. */
export const CORRECTION_TEXT_MAX = 300;
export const CORRECTION_PATHS_MAX = 10;
const PATH_MAX = 300;

export class CorrectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CorrectionError';
  }
}

export interface Correction {
  id: string;
  workspaceId: string | null;
  sessionId: string | null;
  ruleId: string | null;
  statementId: string | null;
  wrong: string;
  right: string;
  paths: string[];
  method: CorrectionMethod;
  createdAt: string;
}

export interface CorrectionInput {
  workspaceId?: string | null;
  sessionId?: string | null;
  ruleId?: string | null;
  statementId?: string | null;
  /** What the agent did. Empty when only the person's words are known (a detected correction without a separator). */
  wrong: string;
  /** What is right instead. Required. */
  right: string;
  paths?: string[];
  method: CorrectionMethod;
  now?: number;
}

/** Text as stored: `<private>` blocks removed, secrets redacted, whitespace collapsed, cut at 300 characters. */
export function cleanCorrectionText(raw: string, max: number = CORRECTION_TEXT_MAX): string {
  const clean = redactText(replacePrivateBlocks(raw, ' ')).replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const head = clean.slice(0, max - 1);
  const word = head.lastIndexOf(' ');
  return `${(word > max * 0.5 ? head.slice(0, word) : head).trimEnd()}…`;
}

function cleanPaths(paths: string[] | undefined): string[] {
  const out: string[] = [];
  for (const item of paths ?? []) {
    if (typeof item !== 'string') continue;
    const clean = cleanCorrectionText(item, PATH_MAX);
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= CORRECTION_PATHS_MAX) break;
  }
  return out;
}

interface Row {
  id: string;
  workspaceId: string | null;
  sessionId: string | null;
  ruleId: string | null;
  statementId: string | null;
  wrong: string;
  right: string;
  pathsJson: string | null;
  method: string;
  createdAt: string;
}

const COLUMNS = `id, workspace_id AS workspaceId, session_id AS sessionId, rule_id AS ruleId, statement_id AS statementId, wrong, "right",
  paths_json AS pathsJson, method, created_at AS createdAt`;

function parsePaths(json: string | null): string[] {
  if (!json) return [];
  try {
    const value = JSON.parse(json) as unknown;
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function toCorrection(row: Row): Correction {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    sessionId: row.sessionId,
    ruleId: row.ruleId,
    statementId: row.statementId,
    wrong: row.wrong,
    right: row.right,
    paths: parsePaths(row.pathsJson),
    method: row.method as CorrectionMethod,
    createdAt: row.createdAt,
  };
}

/** Store one correction. Throws `CorrectionError` when the right side is empty once cleaned. */
export function addCorrection(db: AccDatabase, input: CorrectionInput): Correction {
  if (!(CORRECTION_METHODS as readonly string[]).includes(input.method)) throw new CorrectionError(`Unknown correction method: ${String(input.method)}.`);
  const right = cleanCorrectionText(input.right);
  if (!right) throw new CorrectionError('Say what is right: the text of the correction is empty.');
  const wrong = cleanCorrectionText(input.wrong);
  const paths = cleanPaths(input.paths);
  const id = ulid(input.now);
  const createdAt = new Date(input.now ?? Date.now()).toISOString();
  db.$sqlite
    .prepare(
      `INSERT INTO rule_corrections (id, workspace_id, session_id, rule_id, statement_id, wrong, "right", paths_json, method, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.workspaceId ?? null,
      input.sessionId ?? null,
      input.ruleId ?? null,
      input.statementId ?? null,
      wrong,
      right,
      paths.length > 0 ? JSON.stringify(paths) : null,
      input.method,
      createdAt
    );
  return {
    id,
    workspaceId: input.workspaceId ?? null,
    sessionId: input.sessionId ?? null,
    ruleId: input.ruleId ?? null,
    statementId: input.statementId ?? null,
    wrong,
    right,
    paths,
    method: input.method,
    createdAt,
  };
}

export interface CorrectionFilter {
  workspaceId?: string;
  ruleId?: string;
  /** ISO time: only corrections created at or after it. */
  since?: string;
  limit?: number;
}

function where(filter: CorrectionFilter): { sql: string; params: string[] } {
  const clauses: string[] = [];
  const params: string[] = [];
  if (filter.workspaceId) {
    clauses.push('workspace_id = ?');
    params.push(filter.workspaceId);
  }
  if (filter.ruleId) {
    clauses.push('rule_id = ?');
    params.push(filter.ruleId);
  }
  if (filter.since) {
    clauses.push('created_at >= ?');
    params.push(filter.since);
  }
  return { sql: clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '', params };
}

/** Corrections, newest first. */
export function listCorrections(db: AccDatabase, filter: CorrectionFilter = {}): Correction[] {
  const { sql, params } = where(filter);
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? 100), 1), 1000);
  const rows = db.$sqlite
    .prepare(`SELECT ${COLUMNS} FROM rule_corrections${sql} ORDER BY created_at DESC, id DESC LIMIT ${limit}`)
    .all(...params) as unknown as Row[];
  return rows.map(toCorrection);
}

export interface CorrectionCount {
  ruleId: string | null;
  count: number;
  lastAt: string;
}

/** Corrections per rule (`ruleId` null: no rule matched), most corrected first. */
export function countCorrectionsByRule(db: AccDatabase, filter: Omit<CorrectionFilter, 'limit' | 'ruleId'> = {}): CorrectionCount[] {
  const { sql, params } = where(filter);
  const rows = db.$sqlite
    .prepare(
      `SELECT rule_id AS ruleId, COUNT(*) AS count, MAX(created_at) AS lastAt FROM rule_corrections${sql} GROUP BY rule_id ORDER BY count DESC, lastAt DESC`
    )
    .all(...params) as { ruleId: string | null; count: number; lastAt: string }[];
  return rows.map((row) => ({ ruleId: row.ruleId, count: Number(row.count), lastAt: row.lastAt }));
}
