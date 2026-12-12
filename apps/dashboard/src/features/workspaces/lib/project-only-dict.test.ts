import { describe, expect, it } from 'vitest';
import { PROJECT_ONLY_DICT } from './project-only-dict';

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();

describe('project-only dictionary', () => {
  const entries = Object.entries(PROJECT_ONLY_DICT) as [string, { en: string; vi: string }][];

  it('has English and Vietnamese copy for every key', () => {
    for (const [key, text] of entries) {
      expect(text.en.trim().length, `${key} en`).toBeGreaterThan(0);
      expect(text.vi.trim().length, `${key} vi`).toBeGreaterThan(0);
    }
  });

  it('uses the same placeholders in both languages', () => {
    for (const [key, text] of entries) expect(placeholders(text.vi), key).toEqual(placeholders(text.en));
  });

  it('names a copy for every kind of change the preview can report', () => {
    for (const change of ['remove', 'add', 'clean', 'kept-modified']) expect(PROJECT_ONLY_DICT).toHaveProperty(`po.dlg.change.${change}`);
  });
});
