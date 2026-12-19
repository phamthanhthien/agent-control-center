import { keywords } from '../registry/search.js';

/*
 * Which rule a correction falls under (docs/design/rules-audit.md §2.2). FTS5 finds the candidates; this score ranks them,
 * because FTS5 `rank` is not comparable across queries: it is the share of the correction's keywords that appear in the rule.
 */

/** A rule is stored as the rule of a correction from this score up (the design's `score >= 0.5`). */
export const RULE_MATCH_MIN = 0.5;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'not',
  'but',
  'was',
  'are',
  'you',
  'your',
  'this',
  'that',
  'with',
  'from',
  'have',
  'has',
  'had',
  'its',
  'into',
  'should',
  'would',
  'could',
  'instead',
  'use',
  'used',
  'using',
  'did',
  'does',
  'don',
  'when',
  'then',
  'than',
  'also',
  'only',
  'any',
  'all',
  'one',
  'out',
  'la',
  'va',
  'cua',
  'khong',
  'nhung',
  'cho',
  'cac',
  'mot',
  'duoc',
  'thi',
  'nen',
  'phai',
  'voi',
  'trong',
  'dung',
  'roi',
  'nay',
  'kia',
]);

/** Keywords of a correction: folded words of 3+ characters, without common filler words, each counted once. */
export function correctionKeywords(text: string): string[] {
  return [...new Set(keywords(text).filter((word) => word.length >= 3 && !STOP_WORDS.has(word)))];
}

/** Share of `words` that appear as words of `ruleText`, 0 to 1 with two decimals. 0 when there are no words. */
export function scoreRuleText(words: string[], ruleText: string): number {
  if (words.length === 0) return 0;
  const present = new Set(keywords(ruleText));
  const hits = words.filter((word) => present.has(word)).length;
  return Math.round((hits / words.length) * 100) / 100;
}
