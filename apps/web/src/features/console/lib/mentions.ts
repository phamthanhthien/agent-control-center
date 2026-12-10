/* The `@` menu of the message box: which word the caret is in, what it asks for, and how a pick changes the text. Pure. */

export interface Trigger {
  /** The text after `@`, up to the caret. */
  query: string;
  /** Index of the `@`. */
  start: number;
  /** Index after the last character of the word (the caret). */
  end: number;
}

/** The `@word` the caret sits at the end of, or null. `@` must start the text or follow white space, so an email address does not open it. */
export function findMention(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1]!)) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query)) return null;
  return { query, start: at, end: caret };
}

export interface MentionItem {
  kind: 'agent' | 'file';
  /** Agent id or file path. */
  value: string;
  label: string;
}

/** Items whose label or value contains every part of the query, agents first, best matches first. */
export function filterMentions(items: MentionItem[], query: string, limit = 30): MentionItem[] {
  const q = query.toLowerCase();
  const score = (item: MentionItem): number => {
    const name = item.label.toLowerCase();
    const value = item.value.toLowerCase();
    if (!q) return item.kind === 'agent' ? 0 : 3;
    if (name.startsWith(q)) return 0;
    if (value.split('/').pop()!.startsWith(q)) return 1;
    if (name.includes(q) || value.includes(q)) return 2;
    return -1;
  };
  return items
    .map((item) => ({ item, s: score(item) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || (a.item.kind === b.item.kind ? a.item.value.localeCompare(b.item.value) : a.item.kind === 'agent' ? -1 : 1))
    .slice(0, limit)
    .map((x) => x.item);
}

/** Replace the `@word` with `replacement` (nothing for an agent: the picker takes it) and give the new text and caret. */
export function applyMention(text: string, trigger: Trigger, replacement: string): { text: string; caret: number } {
  const tail = text.slice(trigger.end);
  const insert = replacement ? `${replacement}${tail.startsWith(' ') ? '' : ' '}` : '';
  const next = `${text.slice(0, trigger.start)}${insert}${tail}`;
  return { text: next, caret: trigger.start + insert.length };
}
