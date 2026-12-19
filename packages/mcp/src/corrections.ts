import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  CorrectionError,
  RULE_MATCH_MIN,
  addCorrection,
  cleanCorrectionText,
  closeDatabase,
  correctionKeywords,
  latestActiveSession,
  openDatabase,
  scoreRuleText,
  searchRegistryIndex,
  type CorrectionMethod,
} from '@acc/db';
import { accHomeDir, freshen, readyIndex, scopedRegistry, toolOf, type HandoffToolOptions, type Scope } from './tools.js';

/*
 * `record_correction` (docs/design/rules-audit.md §2.2): the person told the agent it was wrong. The correction is stored in
 * `rule_corrections` with the rule it concerns, given by the agent or found by matching the text against the rules.
 */

/** Rules returned to the agent as "this falls under rule X". */
export const MATCHED_RULES_MAX = 3;

export interface RecordCorrectionArgs {
  wrong?: string;
  right?: string;
  ruleId?: string;
  paths?: string[];
}

export interface MatchedRule {
  id: string;
  title: string;
  /** Share of the correction's keywords found in the rule, 0 to 1. */
  score: number;
}

export interface RecordCorrectionOptions extends HandoffToolOptions {
  /** `prompt` when the person ran the `correct` prompt just before; `tool` (default) when the agent called it on its own. */
  method?: Extract<CorrectionMethod, 'tool' | 'prompt'>;
}

/**
 * Rules of the scoped registry ranked by how much of the correction they cover. FTS5 over the registry index picks the
 * candidates; the score is the share of the correction's keywords in the rule text.
 */
export function matchRules(root: string, scope: Scope, text: string): MatchedRule[] {
  const words = correctionKeywords(text);
  if (words.length === 0) return [];
  const rules = scopedRegistry(root, scope).rules;
  if (rules.length === 0) return [];
  let candidates = rules;
  try {
    const { file, key } = readyIndex(root, scope);
    const found = new Set(searchRegistryIndex(file, words.join(' '), { any: true, scopeKey: key, kind: 'rule' }).map((hit) => hit.id));
    candidates = rules.filter((rule) => found.has(rule.id));
  } catch {
    // The index is a helper: without it every rule is scored.
  }
  return candidates
    .map((rule) => ({ id: rule.id, title: rule.title, score: scoreRuleText(words, `${rule.title}\n${rule.description ?? ''}\n${rule.body}`) }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, MATCHED_RULES_MAX);
}

/**
 * `record_correction`: store what the agent did wrong and what is right. The text is cleaned like a memory (private blocks
 * removed, secrets redacted). With no known `ruleId` the rule is the best match with a score of at least 0.5, if any.
 */
export async function recordCorrectionTool(root: string, scope: Scope, args: RecordCorrectionArgs, client?: string, options: RecordCorrectionOptions = {}) {
  if (scope.off) return { recorded: false, reason: 'ACC is off for this repo.' };
  if (!existsSync(path.join(accHomeDir(), 'acc.db'))) return { recorded: false, reason: 'ACC database not found. Run acc init.' };
  const wrong = cleanCorrectionText(String(args.wrong ?? ''));
  const right = cleanCorrectionText(String(args.right ?? ''));
  if (!wrong || !right) return { recorded: false, reason: 'Pass wrong (what you did) and right (what is right instead), one sentence each.' };
  const given = typeof args.ruleId === 'string' ? args.ruleId.trim() : '';
  const known = given ? scopedRegistry(root, scope).rules.some((rule) => rule.id === given) : false;
  const matched = matchRules(root, scope, `${wrong} ${right}`);
  const ruleId = known ? given : (matched.find((match) => match.score >= RULE_MATCH_MIN)?.id ?? null);
  const db = openDatabase(path.join(accHomeDir(), 'acc.db'));
  try {
    const workspace = scope.workspaceId ?? null;
    // The server does not know which session it serves: the source is the latest running session of this client's tool in the repo.
    let sessionId: string | null = null;
    if (workspace) {
      await (options.freshen ?? freshen)(db);
      sessionId = latestActiveSession(db, workspace, toolOf(client).tool)?.sessionId ?? null;
    }
    const stored = addCorrection(db, {
      workspaceId: workspace,
      sessionId,
      ruleId,
      wrong,
      right,
      paths: Array.isArray(args.paths) ? args.paths : undefined,
      method: options.method ?? 'tool',
    });
    return {
      recorded: true,
      id: stored.id,
      ...(ruleId ? { ruleId } : {}),
      matchedRules: matched,
    };
  } catch (error) {
    if (error instanceof CorrectionError) return { recorded: false, reason: error.message };
    throw error;
  } finally {
    closeDatabase(db);
  }
}
