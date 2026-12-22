import { createHash } from 'node:crypto';
import { normalizeNewlines } from '../config/hash.js';
import type { Statement } from './types.js';

/*
 * Statements of a rule body (docs/design/rules-audit.md §3.1): each list item, and each paragraph outside a list.
 * Headings and code blocks are context, not statements. The id survives reordering and changes when the text changes.
 */

const FENCE = /^\s{0,3}(```+|~~~+)/;
const HEADING = /^\s{0,3}#{1,6}(\s|$)/;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,3}[.)])\s+/;
const RULE_LINE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
function stripComments(body: string): string {
  // Check the output suffix too: removing a comment can join two halves of another opener.
  const out: string[] = [];
  for (let i = 0; i < body.length; i++) {
    out.push(body.charAt(i));
    if (out.at(-1) !== '-' || out.at(-2) !== '-' || out.at(-3) !== '!' || out.at(-4) !== '<') continue;
    out.length -= 4;
    const end = body.indexOf('-->', i + 1);
    if (end < 0) break;
    i = end + 2;
  }
  return out.join('');
}

/** A blank line, a code fence, a heading or a rule line: never part of a statement's own text. */
export function isStructuralLine(line: string): boolean {
  return line.trim() === '' || FENCE.test(line) || HEADING.test(line) || RULE_LINE.test(line);
}

/** Statement id of a rule and the text of one statement. The text is trimmed and its whitespace collapsed first. */
export function statementId(ruleId: string, text: string): string {
  const normalized = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  return `${ruleId}#${createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 10)}`;
}

function clean(raw: string): string {
  return raw
    .replace(/^\s*\[[ xX]\]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A statement says something: it holds at least one letter or digit. */
function hasWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

/** Statements of a rule body (frontmatter already split off), in order. A repeated sentence is one statement. */
export function splitStatements(ruleId: string, body: string): Statement[] {
  const lines = stripComments(normalizeNewlines(body)).split('\n');
  const out: Statement[] = [];
  const seen = new Set<string>();
  let heading: string | null = null;
  let current: string[] = [];
  let currentHeading: string | null = null;
  let fence: string | null = null;
  let quoted = false;

  const flush = (): void => {
    if (current.length === 0) return;
    const text = clean(current.join(' '));
    current = [];
    if (!hasWords(text)) return;
    const id = statementId(ruleId, text);
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, ruleId, text, heading: currentHeading });
  };
  const start = (line: string): void => {
    flush();
    current = [line];
    currentHeading = heading;
    quoted = false;
  };

  for (const line of lines) {
    const opener = FENCE.exec(line);
    if (fence !== null) {
      if (opener && opener[1]!.startsWith(fence[0]!) && opener[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (opener) {
      flush();
      fence = opener[1]!;
      continue;
    }
    if (line.trim() === '' || RULE_LINE.test(line)) {
      flush();
      continue;
    }
    if (HEADING.test(line)) {
      flush();
      heading =
        line
          .replace(/^\s{0,3}#{1,6}\s*/, '')
          .replace(/\s+#+\s*$/, '')
          .trim() || null;
      continue;
    }
    if (LIST_ITEM.test(line)) {
      start(line.replace(LIST_ITEM, ''));
      continue;
    }
    // A paragraph line, or the continuation of a list item or paragraph. A quote starts a statement of its own.
    const quote = /^\s*>/.test(line);
    const text = line.replace(/^\s*>\s?/, '');
    if (current.length === 0 || (quote && !quoted)) {
      start(text);
      quoted = quote;
    } else current.push(text);
  }
  flush();
  return out;
}
