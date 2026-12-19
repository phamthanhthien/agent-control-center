import { FINDING_STATUSES, VERDICTS, type Finding, type FindingStatus, type StoredFinding } from '@acc/core';
import type { AccDatabase } from '../client.js';
import { inTransaction } from '../memory/store.js';

/*
 * `rule_audit_findings` (docs/design/rules-audit.md §3.6). A re-run replaces `open` findings and keeps `dismissed` ones
 * while the statement id and the facts hash are the same. `accepted` moves to `done` by itself when a later scan finds the
 * check (the verdict becomes `enforced`). `updated_at` is the time of the last audit that saw the statement.
 */

/** The key of a workspace in the table: the empty string stands for the global audit. */
export const GLOBAL_AUDIT = '';

const keyOf = (workspaceId: string | null | undefined): string => workspaceId ?? GLOBAL_AUDIT;

interface Row {
  statementId: string;
  workspaceId: string;
  ruleId: string;
  verdict: string;
  findingJson: string;
  status: string;
  factsHash: string;
  updatedAt: string;
}

const COLUMNS = `statement_id AS statementId, workspace_id AS workspaceId, rule_id AS ruleId, verdict, finding_json AS findingJson,
  status, facts_hash AS factsHash, updated_at AS updatedAt`;

function parseFinding(json: string): Finding | null {
  try {
    const value = JSON.parse(json) as Partial<Finding> | null;
    if (!value || typeof value !== 'object') return null;
    if (typeof value.statementId !== 'string' || typeof value.ruleId !== 'string' || typeof value.text !== 'string') return null;
    if (!VERDICTS.includes(value.verdict as never)) return null;
    return {
      statementId: value.statementId,
      ruleId: value.ruleId,
      workspaceId: typeof value.workspaceId === 'string' ? value.workspaceId : null,
      text: value.text,
      verdict: value.verdict as Finding['verdict'],
      suggestions: Array.isArray(value.suggestions) ? value.suggestions : [],
      basis: Array.isArray(value.basis) ? value.basis.filter((item): item is string => typeof item === 'string') : [],
      corrections: typeof value.corrections === 'number' ? value.corrections : 0,
      source: value.source === 'llm' ? 'llm' : 'catalog',
      confidence: typeof value.confidence === 'number' ? value.confidence : 0,
    };
  } catch {
    return null;
  }
}

function toStored(row: Row): StoredFinding | null {
  const finding = parseFinding(row.findingJson);
  if (!finding) return null;
  const status = (FINDING_STATUSES as readonly string[]).includes(row.status) ? (row.status as FindingStatus) : 'open';
  return { finding, status, factsHash: row.factsHash, updatedAt: row.updatedAt };
}

export interface SaveFindingsInput {
  /** Null for the global audit. */
  workspaceId: string | null;
  findings: Finding[];
  factsHash: string;
  /** Rules this run looked at. Stored findings of these rules that the run no longer produced are removed. `'all'`: every rule. */
  scope: 'all' | string[];
  now?: number;
}

export interface SaveFindingsResult {
  added: number;
  /** `open` findings and others that were rewritten with the new verdict. */
  updated: number;
  /** `dismissed` findings left as they were. */
  keptDismissed: number;
  /** `accepted` findings that became `done` because the check is now in the repo. */
  done: number;
  /** Stored findings of statements that no longer exist. */
  removed: number;
}

/** Store the findings of one audit run. Never touches findings of other workspaces. */
export function saveFindings(db: AccDatabase, input: SaveFindingsInput): SaveFindingsResult {
  const workspace = keyOf(input.workspaceId);
  const at = new Date(input.now ?? Date.now()).toISOString();
  const result: SaveFindingsResult = { added: 0, updated: 0, keptDismissed: 0, done: 0, removed: 0 };
  const sqlite = db.$sqlite;
  return inTransaction(db, () => {
    const existing = new Map(
      (sqlite.prepare(`SELECT ${COLUMNS} FROM rule_audit_findings WHERE workspace_id = ?`).all(workspace) as unknown as Row[]).map((row) => [
        row.statementId,
        row,
      ])
    );
    const insert = sqlite.prepare(
      `INSERT INTO rule_audit_findings (statement_id, workspace_id, rule_id, verdict, finding_json, status, facts_hash, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (statement_id, workspace_id) DO UPDATE SET rule_id = excluded.rule_id, verdict = excluded.verdict,
         finding_json = excluded.finding_json, status = excluded.status, facts_hash = excluded.facts_hash, updated_at = excluded.updated_at`
    );
    const touch = sqlite.prepare('UPDATE rule_audit_findings SET updated_at = ? WHERE statement_id = ? AND workspace_id = ?');
    const seen = new Set<string>();
    for (const finding of input.findings) {
      seen.add(finding.statementId);
      const before = existing.get(finding.statementId);
      const write = (status: FindingStatus): void => {
        insert.run(finding.statementId, workspace, finding.ruleId, finding.verdict, JSON.stringify(finding), status, input.factsHash, at);
      };
      if (!before) {
        write('open');
        result.added += 1;
      } else if (before.status === 'dismissed' && before.factsHash === input.factsHash) {
        touch.run(at, finding.statementId, workspace);
        result.keptDismissed += 1;
      } else if (before.status === 'accepted' && finding.verdict === 'enforced') {
        write('done');
        result.done += 1;
      } else if (before.status === 'accepted') {
        write('accepted');
        result.updated += 1;
      } else if (before.status === 'done' && finding.verdict === 'enforced') {
        write('done');
        result.updated += 1;
      } else {
        // `open`, a `dismissed` one whose facts changed, or a `done` one whose check has gone: back to the person.
        write('open');
        result.updated += 1;
      }
    }
    const scoped = input.scope === 'all' ? null : new Set(input.scope);
    const drop = sqlite.prepare('DELETE FROM rule_audit_findings WHERE statement_id = ? AND workspace_id = ?');
    for (const row of existing.values()) {
      if (seen.has(row.statementId) || (scoped && !scoped.has(row.ruleId))) continue;
      drop.run(row.statementId, workspace);
      result.removed += 1;
    }
    return result;
  });
}

export interface FindingFilter {
  /** A workspace id, or `null` for the global audit. Left out: every workspace. */
  workspaceId?: string | null;
  ruleId?: string;
  status?: FindingStatus;
}

/** Stored findings, ordered by rule and statement. A row that cannot be read is skipped. */
export function listFindings(db: AccDatabase, filter: FindingFilter = {}): (StoredFinding & { workspaceKey: string })[] {
  const clauses: string[] = [];
  const params: string[] = [];
  if (filter.workspaceId !== undefined) {
    clauses.push('workspace_id = ?');
    params.push(keyOf(filter.workspaceId));
  }
  if (filter.ruleId) {
    clauses.push('rule_id = ?');
    params.push(filter.ruleId);
  }
  if (filter.status) {
    clauses.push('status = ?');
    params.push(filter.status);
  }
  const where = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.$sqlite
    .prepare(`SELECT ${COLUMNS} FROM rule_audit_findings${where} ORDER BY workspace_id, rule_id, statement_id`)
    .all(...params) as unknown as Row[];
  return rows.flatMap((row) => {
    const stored = toStored(row);
    return stored ? [{ ...stored, workspaceKey: row.workspaceId }] : [];
  });
}

export class FindingNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FindingNotFoundError';
  }
}

/**
 * `acc rules audit dismiss`: mark a statement's finding `dismissed`. With no workspace given and no global finding, the
 * statement must have exactly one finding elsewhere; with several the caller has to say which workspace.
 * Returns the workspace key the finding was in (`''` for the global audit).
 */
export function dismissFinding(db: AccDatabase, statementId: string, workspaceId?: string | null): string {
  const sqlite = db.$sqlite;
  let key: string;
  if (workspaceId !== undefined) key = keyOf(workspaceId);
  else {
    const rows = sqlite
      .prepare('SELECT workspace_id AS workspaceId FROM rule_audit_findings WHERE statement_id = ? ORDER BY workspace_id')
      .all(statementId) as {
      workspaceId: string;
    }[];
    if (rows.length > 1)
      throw new FindingNotFoundError(`${statementId} has findings in ${rows.map((row) => row.workspaceId || '(global)').join(', ')}: pass --workspace <id>.`);
    key = rows[0]?.workspaceId ?? GLOBAL_AUDIT;
  }
  const changed = sqlite
    .prepare("UPDATE rule_audit_findings SET status = 'dismissed' WHERE statement_id = ? AND workspace_id = ?")
    .run(statementId, key).changes;
  if (Number(changed) === 0) throw new FindingNotFoundError(`No audit finding ${statementId}${key ? ` in ${key}` : ''}. Run acc rules audit first.`);
  return key;
}

export interface RuleNeedingAudit {
  workspaceId: string | null;
  ruleId: string;
  /** Corrections of the rule in the window. */
  count: number;
  lastAt: string;
}

/**
 * Rules corrected `min` times or more in the last `days` days with no audit since their latest correction (`acc doctor`,
 * docs/design/rules-audit.md §4.2). An audit of the workspace or a global one counts. Most corrected first.
 */
export function rulesNeedingAudit(db: AccDatabase, options: { now?: number; days?: number; min?: number } = {}): RuleNeedingAudit[] {
  const now = options.now ?? Date.now();
  const since = new Date(now - (options.days ?? 30) * 86_400_000).toISOString();
  const groups = db.$sqlite
    .prepare(
      `SELECT workspace_id AS workspaceId, rule_id AS ruleId, COUNT(*) AS count, MAX(created_at) AS lastAt
         FROM rule_corrections
        WHERE rule_id IS NOT NULL AND created_at >= ?
        GROUP BY workspace_id, rule_id
       HAVING COUNT(*) >= ?
        ORDER BY count DESC, lastAt DESC, ruleId`
    )
    .all(since, options.min ?? 3) as { workspaceId: string | null; ruleId: string; count: number; lastAt: string }[];
  const audited = db.$sqlite.prepare('SELECT 1 FROM rule_audit_findings WHERE rule_id = ? AND workspace_id IN (?, ?) AND updated_at >= ? LIMIT 1');
  return groups
    .filter((group) => !audited.get(group.ruleId, group.workspaceId ?? GLOBAL_AUDIT, GLOBAL_AUDIT, group.lastAt))
    .map((group) => ({ workspaceId: group.workspaceId, ruleId: group.ruleId, count: Number(group.count), lastAt: group.lastAt }));
}
