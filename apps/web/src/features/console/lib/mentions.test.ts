import { describe, expect, it } from 'vitest';
import { applyMention, filterMentions, findMention, type MentionItem } from './mentions';

describe('findMention', () => {
  it('finds the word after @ at the caret', () => {
    expect(findMention('ask @ki', 7)).toEqual({ query: 'ki', start: 4, end: 7 });
    expect(findMention('@', 1)).toEqual({ query: '', start: 0, end: 1 });
  });
  it('ignores an email address, a closed word and text with no @', () => {
    expect(findMention('mail me@x.io', 12)).toBeNull();
    expect(findMention('ask @kiro now', 13)).toBeNull();
    expect(findMention('plain', 5)).toBeNull();
  });
});

describe('filterMentions', () => {
  const items: MentionItem[] = [
    { kind: 'file', value: 'src/kiro-notes.md', label: 'kiro-notes.md' },
    { kind: 'agent', value: 'kiro', label: 'Kiro' },
    { kind: 'agent', value: 'cursor', label: 'Cursor' },
    { kind: 'file', value: 'src/app.ts', label: 'app.ts' },
  ];
  it('lists agents first with no query', () => {
    expect(filterMentions(items, '').map((i) => i.value)).toEqual(['cursor', 'kiro', 'src/app.ts', 'src/kiro-notes.md']);
  });
  it('matches by prefix before substring and drops the rest', () => {
    expect(filterMentions(items, 'ki').map((i) => i.value)).toEqual(['kiro', 'src/kiro-notes.md']);
    expect(filterMentions(items, 'zzz')).toEqual([]);
  });
});

describe('applyMention', () => {
  it('puts a file path in place of the word and moves the caret after it', () => {
    const t = { query: 'ap', start: 4, end: 7 };
    expect(applyMention('see @ap now', t, '@src/app.ts')).toEqual({ text: 'see @src/app.ts now', caret: 15 });
  });
  it('removes the word for an agent pick', () => {
    expect(applyMention('hi @ki', { query: 'ki', start: 3, end: 6 }, '')).toEqual({ text: 'hi ', caret: 3 });
  });
});
