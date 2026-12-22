import { splitFrontmatter } from '../config/frontmatter.js';
import { normalizeNewlines } from '../config/hash.js';
import { isStructuralLine, splitStatements } from './statements.js';

/*
 * "Shorten rule" of the audit view (docs/design/rules-audit.md A6.3): take one statement out of a rule file once the repo
 * enforces it. The text is cut by lines. A line range is the right one when the statements of what is left are exactly the
 * statements of the rule minus the target, so the cut follows the same splitting the audit uses and cannot take a
 * neighbour with it.
 */

/** Longest statement, in lines, that is cut out. */
const MAX_SPAN = 40;
/** Longer bodies are left to a person. */
const MAX_LINES = 600;

export interface ShortenResult {
  /** The whole file after the cut: frontmatter untouched, line endings as in the file. */
  text: string;
  /** Lines taken out, without their line endings. */
  removed: string[];
  /** 1-based line of `removed[0]` in the file before the cut. */
  startLine: number;
}

const key = (ids: readonly string[]): string => [...ids].sort().join('\n');

/**
 * `source` (a whole rule file) without the statement `statementId`. Null when the rule has no such statement, when its text
 * cannot be cut without touching another statement (the same sentence twice, a statement of more than 40 lines) or when
 * the body is longer than 600 lines.
 */
export function removeStatement(source: string, ruleId: string, statementId: string): ShortenResult | null {
  const { body } = splitFrontmatter(source);
  const head = source.slice(0, source.length - body.length);
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const lines = normalizeNewlines(body).split('\n');
  if (lines.length > MAX_LINES) return null;
  const ids = splitStatements(ruleId, body).map((statement) => statement.id);
  if (!ids.includes(statementId)) return null;
  const wanted = key(ids.filter((id) => id !== statementId));
  const lineOffset = head === '' ? 0 : normalizeNewlines(head).split('\n').length - 1;
  for (let span = 1; span <= Math.min(MAX_SPAN, lines.length); span += 1) {
    for (let start = 0; start + span <= lines.length; start += 1) {
      // Only the lines of the statement itself go: cutting a fence or a heading changes how the rest is read.
      if (lines.slice(start, start + span).some(isStructuralLine)) continue;
      const rest = [...lines.slice(0, start), ...lines.slice(start + span)];
      if (key(splitStatements(ruleId, rest.join('\n')).map((statement) => statement.id)) !== wanted) continue;
      // A blank line on each side of the cut would leave two in a row.
      while (start > 0 && start < rest.length && rest[start - 1]!.trim() === '' && rest[start]!.trim() === '') rest.splice(start, 1);
      return { text: head + rest.join(eol), removed: lines.slice(start, start + span), startLine: lineOffset + start + 1 };
    }
  }
  return null;
}
