import { describe, expect, it } from 'vitest';
import { INSTALL_DICT } from './install-dict';

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();

describe('quick install dictionary', () => {
  const entries = Object.entries(INSTALL_DICT) as [string, { en: string; vi: string }][];

  it('has English and Vietnamese copy for every key', () => {
    for (const [key, text] of entries) {
      expect(text.en.trim().length, `${key} en`).toBeGreaterThan(0);
      expect(text.vi.trim().length, `${key} vi`).toBeGreaterThan(0);
    }
  });

  it('uses the same placeholders in both languages', () => {
    for (const [key, text] of entries) expect(placeholders(text.vi), key).toEqual(placeholders(text.en));
  });

  it('names a copy for every kind, clash place, trash reason and update change the UI can show', () => {
    for (const kind of ['skill', 'rule', 'prompt', 'mcp']) expect(INSTALL_DICT).toHaveProperty(`qi.kind.${kind}`);
    for (const where of ['registry', 'project', 'library']) expect(INSTALL_DICT).toHaveProperty(`qi.where.${where}`);
    for (const reason of ['removed', 'replaced', 'updated']) expect(INSTALL_DICT).toHaveProperty(`tr.reason.${reason}`);
    for (const change of ['changed', 'added', 'removed']) expect(INSTALL_DICT).toHaveProperty(`in.upd.change.${change}`);
  });
});
