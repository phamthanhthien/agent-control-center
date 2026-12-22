/*
 * Rules audit (docs/design/rules-audit.md §3): each statement of a rule gets a verdict, and where a tool could hold the
 * statement, a concrete suggestion. ACC never applies a suggestion (§1.3).
 */

export type Verdict =
  /** The repo already checks it: the prose can go or be shortened. */
  | 'enforced'
  /** A check can hold it: see the suggestion. */
  | 'enforceable'
  /** A check covers part of it; the rest stays prose. */
  | 'partly'
  /** Judgment, style or process a tool cannot check. */
  | 'prose'
  /** The repo config contradicts it (Prettier `endOfLine: "crlf"` against an LF rule). */
  | 'conflict';

export const VERDICTS: readonly Verdict[] = ['conflict', 'enforceable', 'partly', 'enforced', 'prose'];

export type CheckKind = 'lint' | 'types' | 'test' | 'format' | 'git' | 'hook' | 'ci' | 'acc-guard';

export interface Enforcement {
  kind: CheckKind;
  ref: string;
}

export interface Suggestion {
  kind: CheckKind;
  /** The tool and setting, for example "@typescript-eslint/no-explicit-any: error". */
  title: string;
  /** Repo-relative file to change, for example ".gitattributes" or "eslint.config.mjs". */
  file: string;
  /** Text to add, in the file's own syntax. Never applied by ACC. */
  snippet: string;
  /** Command that proves the check works once added, for example "pnpm lint". */
  verify?: string;
  /** Packages the check needs that RepoFacts does not list. */
  needs?: string[];
}

export interface Finding {
  enforcedBy?: Enforcement[];
  statementId: string;
  ruleId: string;
  /** Null for the global audit (no repo facts). */
  workspaceId: string | null;
  text: string;
  verdict: Verdict;
  suggestions: Suggestion[];
  /** Why: the RepoFacts keys or catalog entry that decided it. */
  basis: string[];
  /** Corrections in the last 30 days that fall under this statement. */
  corrections: number;
  source: 'catalog' | 'llm';
  /** 0 to 1. 0 means no catalog entry matched and nobody looked yet. */
  confidence: number;
}

/** One statement of a rule body (§3.1). */
export interface Statement {
  /** `<rule id>#<first 10 hex characters of the sha256 of the normalized text>`. */
  id: string;
  ruleId: string;
  text: string;
  /** Nearest heading above the statement: context, not a statement itself. */
  heading: string | null;
}

/** A finding as stored, with what the person did with it. */
export type FindingStatus = 'open' | 'accepted' | 'dismissed' | 'done';

export const FINDING_STATUSES: readonly FindingStatus[] = ['open', 'accepted', 'dismissed', 'done'];

export interface StoredFinding {
  finding: Finding;
  status: FindingStatus;
  factsHash: string;
  updatedAt: string;
}
