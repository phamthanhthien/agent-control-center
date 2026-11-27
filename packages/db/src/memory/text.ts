import { redactText } from '@acc/hooks-runtime';
import { MEMORY_TEXT_MAX, MemoryError } from './types.js';

/** Lowercase, no diacritics, `đ` as `d`. The same fold is applied to stored text and to queries. */
export function foldText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

/** Folded words and numbers of a text. */
export function tokenize(value: string): string[] {
  return foldText(value).match(/[\p{L}\p{N}]+/gu) ?? [];
}

const PRIVATE_BLOCK = /<private>[\s\S]*?<\/private>/gi;

/** Cut at the last sentence end, else the last word, within `max` characters. */
function cutAt(value: string, max: number): string {
  if (value.length <= max) return value;
  const head = value.slice(0, max - 1);
  const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('; '));
  if (sentence > max * 0.5) return head.slice(0, sentence + 1);
  const word = head.lastIndexOf(' ');
  return `${(word > max * 0.5 ? head.slice(0, word) : head).trimEnd()}…`;
}

export interface CleanedText {
  text: string;
  /** True when the text had to be shortened to fit 300 characters. */
  truncated: boolean;
}

/**
 * Text as it is stored: `<private>` blocks removed, secrets redacted, whitespace collapsed. A text over 300 characters is
 * rejected unless `truncate` is set (imports), in which case it is cut at a sentence or word end.
 */
export function cleanMemoryText(raw: string, options: { truncate?: boolean } = {}): CleanedText {
  const stripped = redactText(raw.replace(PRIVATE_BLOCK, ' ')).replace(/\s+/g, ' ').trim();
  if (!stripped) throw new MemoryError('invalid', 'The memory text is empty.');
  if (stripped.length <= MEMORY_TEXT_MAX) return { text: stripped, truncated: false };
  if (!options.truncate) {
    throw new MemoryError('invalid', `A memory is one sentence of at most ${MEMORY_TEXT_MAX} characters (this one has ${stripped.length}).`);
  }
  return { text: cutAt(stripped, MEMORY_TEXT_MAX), truncated: true };
}

export function normalizeForMatch(value: string): string {
  return tokenize(value).join(' ');
}

/** Jaccard similarity of the word sets of two texts, 0 to 1. */
export function similarity(a: string, b: string): number {
  const left = new Set(tokenize(a));
  const right = new Set(tokenize(b));
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

/** FTS5 MATCH expression for a free-text query: quoted words joined with OR, prefix match on words of 3+ characters. */
export function ftsQuery(query: string): string | null {
  const words = [...new Set(tokenize(query).filter((word) => word.length > 1))].slice(0, 16);
  if (words.length === 0) return null;
  return words.map((word) => (word.length >= 3 ? `"${word}"*` : `"${word}"`)).join(' OR ');
}

/** Negation markers. Matched on the raw text because folding makes `dùng` (use) and `đừng` (do not) the same word. */
const NEGATION =
  /(?<![\p{L}\p{N}])(?:not|no|never|cannot|without|avoid|stop|don'?t|doesn'?t|isn'?t|aren'?t|shouldn'?t|won'?t|can'?t|remove[sd]?|drop(?:ped)?|delete[sd]?|disable[sd]?|deprecated?|ban(?:ned)?|forbid(?:den)?|không|khong|chẳng|đừng|chớ|bỏ|ngừng|tránh|cấm|tắt|xoá|xóa|loại bỏ)(?![\p{L}\p{N}])/iu;

/** True when the sentence says not to, or to stop, remove or disable something. */
export function isNegative(text: string): boolean {
  return NEGATION.test(text.replace(/\bno-op\b/gi, ' '));
}
