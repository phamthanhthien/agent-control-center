import type { AuditCorrection } from '@acc/core';
import { RULE_MATCH_MIN, correctionKeywords, scoreRuleText } from './match.js';
import type { Correction } from './store.js';

/*
 * Which statement of a rule a correction falls under (docs/design/rules-audit.md §3.1). A correction is stored against a rule
 * (`statement_id` is empty until now). The audit splits the rule into statements and picks the one whose words cover the
 * most keywords of the correction, with the same score and threshold as the match of correction to rule.
 */

export interface StatementRef {
  id: string;
  text: string;
}

/**
 * Corrections of the given rules, each with the statement it falls under, or `statementId: null` when no single statement
 * stands out. A rule with one statement owns all of its corrections. Corrections of other rules are left out.
 */
export function attributeCorrections(corrections: Correction[], statementsByRule: ReadonlyMap<string, StatementRef[]>): AuditCorrection[] {
  const out: AuditCorrection[] = [];
  for (const correction of corrections) {
    if (!correction.ruleId) continue;
    const statements = statementsByRule.get(correction.ruleId);
    if (!statements) continue;
    let statementId: string | null = null;
    if (correction.statementId && statements.some((item) => item.id === correction.statementId)) statementId = correction.statementId;
    else if (statements.length === 1) statementId = statements[0]!.id;
    else {
      const words = correctionKeywords(`${correction.wrong} ${correction.right}`);
      let best = 0;
      for (const statement of statements) {
        const score = scoreRuleText(words, statement.text);
        if (score > best) {
          best = score;
          statementId = statement.id;
        }
      }
      if (best < RULE_MATCH_MIN) statementId = null;
    }
    out.push({ ruleId: correction.ruleId, statementId, createdAt: correction.createdAt });
  }
  return out;
}
