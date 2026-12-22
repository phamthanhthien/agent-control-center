import type { AuditSummary, Finding, FindingStatus } from '@acc/core';
import type { Outcome } from './app.js';

/*
 * Payloads of the rules audit routes (/api/v1/library/rules/audit* and /library/rules/corrections, docs/design/rules-audit.md
 * A6.4): the Audit tab of Library > Rules and the Audit section of a rule page. Types only, so browser code (apps/dashboard)
 * can import them without pulling in Node modules. The CLI package does the work (`rulesAudit`, `dismissFinding`) and the
 * host injects it as AuditServices.
 */

export type { AuditSummary, CheckKind, Finding, FindingStatus, Suggestion, Verdict } from '@acc/core';

/** A finding with what the person did with it. */
export interface AuditRow extends Finding {
  status: FindingStatus;
}

/** What the Audit view shows for one workspace (or for the registry and library rules when `workspace` is null). */
export interface AuditView {
  /** The workspace the findings are for; null for the global audit, which has no repo facts. */
  workspace: string | null;
  /** Workspaces the picker offers. */
  workspaces: string[];
  /** Ranked: conflicts first, then the most corrected, then by verdict. Dismissed findings are included. */
  findings: AuditRow[];
  summary: AuditSummary;
  /** When the findings were last written, ISO time. Null when no audit has run for this workspace. */
  checkedAt: string | null;
  /** False when acc.db does not exist yet, so nothing can be stored. */
  stored: boolean;
  /** Ids of the rules that are project rules: their file can be shortened from the view. */
  projectRules: string[];
  /** Rules loaded on demand in this workspace (`acc budget on-demand`), by id. */
  onDemand: string[];
}

export interface CorrectionRow {
  id: string;
  workspaceId: string | null;
  sessionId: string | null;
  ruleId: string | null;
  statementId: string | null;
  wrong: string;
  right: string;
  paths: string[];
  method: 'tool' | 'prompt' | 'detected';
  createdAt: string;
}

export interface CorrectionsView {
  corrections: CorrectionRow[];
  byRule: { ruleId: string | null; count: number; lastAt: string }[];
}

/** The cut "Shorten rule" makes in a project rule file. */
export interface ShortenView {
  ruleId: string;
  statementId: string;
  /** Path of the rule file with the home folder written as `~`. */
  path: string;
  /** 1-based line of the first removed line. */
  startLine: number;
  added?: string;
  removed: string[];
  /** True when the file was written; false for a preview. */
  applied: boolean;
}

export interface AuditQuery {
  /** Null for the global audit. */
  workspace: string | null;
  /** Only this rule's findings. */
  rule?: string;
}

export interface CorrectionsQuery {
  workspace?: string;
  rule?: string;
  /** `7d`, `12h`, `2w`, `30m` or an ISO date. */
  since?: string;
}

/** Audit services the host injects. Each failure comes back as `{ ok: false, message }`. */
export interface AuditServices {
  /** The findings stored by the last audit, with their status. Runs nothing. */
  read(query: AuditQuery): Promise<AuditView>;
  /** Run the audit like `acc rules audit`, store the findings and answer them. */
  run(query: AuditQuery & { resolve?: boolean }): Promise<Outcome<{ view: AuditView }>>;
  /** Same as `acc rules audit dismiss <statement-id> --workspace <id>`. */
  dismiss(statementId: string, workspace: string | null): Promise<Outcome<object>>;
  /** Corrections people made to agents, newest first. */
  corrections(query: CorrectionsQuery): Promise<CorrectionsView>;
  /** Same as `acc budget on-demand rule <id> --workspace <ws>`. */
  onDemand(rule: string, workspace: string): Promise<Outcome<{ message: string }>>;
  /** Cut one statement out of a project rule file. `apply: false` only previews the cut. */
  shorten(input: { rule: string; statementId: string; workspace: string; apply: boolean }): Promise<Outcome<{ shorten: ShortenView }>>;
}
