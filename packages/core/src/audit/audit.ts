import { heuristicEstimator, type TokenEstimator } from '../budget/estimator.js';
import type { RepoFacts } from '../registry/scan.js';
import { catalogVerdict } from './catalog.js';
import { splitStatements } from './statements.js';
import type { Finding, Verdict } from './types.js';

/*
 * The audit engine (docs/design/rules-audit.md §3.5): statements of the rules, a catalog verdict for each, corrections
 * counted per statement, and the findings in the order a person should look at them. Pure: no files, no database.
 */

/** Corrections count for ranking when they were made in this window (§3.5). */
export const CORRECTION_WINDOW_DAYS = 30;

export interface AuditRule {
  id: string;
  body: string;
}

/** A correction as the audit needs it. `statementId` is null for a correction that falls under no single statement. */
export interface AuditCorrection {
  ruleId: string | null;
  statementId: string | null;
  createdAt: string;
}

export interface AuditInput {
  rules: AuditRule[];
  /** Repo facts of the workspace, or null for the global audit (verdicts are then `enforceable` or `prose` only). */
  facts: RepoFacts | null;
  workspaceId: string | null;
  corrections?: AuditCorrection[];
  now?: number;
  /** Tokens of a rule, for ranking. Default: the heuristic estimate of its body. */
  estimator?: TokenEstimator;
}

const VERDICT_ORDER: Record<Verdict, number> = { conflict: 0, enforceable: 1, partly: 2, enforced: 3, prose: 4 };

/** Findings for every statement of every rule, ranked: conflicts, then most corrected, then by verdict, then by token cost. */
export function auditRules(input: AuditInput): Finding[] {
  const now = input.now ?? Date.now();
  const since = now - CORRECTION_WINDOW_DAYS * 86_400_000;
  const estimator = input.estimator ?? heuristicEstimator;
  const recent = new Map<string, number>();
  for (const item of input.corrections ?? []) {
    if (!item.statementId) continue;
    const at = Date.parse(item.createdAt);
    if (Number.isFinite(at) && at >= since) recent.set(item.statementId, (recent.get(item.statementId) ?? 0) + 1);
  }
  const cost = new Map<string, number>();
  const findings: Finding[] = [];
  for (const rule of input.rules) {
    cost.set(rule.id, estimator.estimate(rule.body));
    for (const statement of splitStatements(rule.id, rule.body)) {
      const answer = catalogVerdict(statement.text, input.facts);
      findings.push({
        statementId: statement.id,
        ruleId: rule.id,
        workspaceId: input.workspaceId,
        text: statement.text,
        verdict: answer.verdict,
        ...(answer.enforcedBy ? { enforcedBy: answer.enforcedBy } : {}),
        suggestions: answer.suggestions,
        basis: answer.basis,
        corrections: recent.get(statement.id) ?? 0,
        source: 'catalog',
        confidence: answer.confidence,
      });
    }
  }
  return rankFindings(findings, cost);
}

/**
 * The order a person should look at findings in (A3.5): conflicts, then the most corrected, then by verdict, then by the
 * token cost of the rule (`cost` by rule id; a rule it does not list costs 0). Sorts a copy.
 */
export function rankFindings(findings: readonly Finding[], cost: ReadonlyMap<string, number> = new Map()): Finding[] {
  return [...findings].sort(
    (left, right) =>
      Number(right.verdict === 'conflict') - Number(left.verdict === 'conflict') ||
      right.corrections - left.corrections ||
      VERDICT_ORDER[left.verdict] - VERDICT_ORDER[right.verdict] ||
      (cost.get(right.ruleId) ?? 0) - (cost.get(left.ruleId) ?? 0) ||
      (left.statementId < right.statementId ? -1 : left.statementId > right.statementId ? 1 : 0)
  );
}

export interface AuditSummary {
  total: number;
  byVerdict: Record<Verdict, number>;
  /** Tokens that statements with an `enforced` verdict still cost (heuristic estimate). */
  enforcedTokens: number;
}

/** Counts per verdict and the tokens the `enforced` statements still cost. */
export function summarizeFindings(findings: Finding[], estimator: TokenEstimator = heuristicEstimator): AuditSummary {
  const byVerdict: Record<Verdict, number> = { enforced: 0, enforceable: 0, partly: 0, prose: 0, conflict: 0 };
  let enforcedTokens = 0;
  for (const finding of findings) {
    byVerdict[finding.verdict] += 1;
    if (finding.verdict === 'enforced') enforcedTokens += estimator.estimate(finding.text);
  }
  return { total: findings.length, byVerdict, enforcedTokens };
}
