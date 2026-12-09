import { describe, expect, it } from 'vitest';
import { BUDGET_DICT } from './dict';

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();

describe('budget dictionary', () => {
  const entries = Object.entries(BUDGET_DICT) as [string, { en: string; vi: string }][];

  it('has English and Vietnamese copy for every key', () => {
    for (const [key, text] of entries) {
      expect(text.en.trim().length, `${key} en`).toBeGreaterThan(0);
      expect(text.vi.trim().length, `${key} vi`).toBeGreaterThan(0);
    }
  });

  it('uses the same placeholders in both languages', () => {
    for (const [key, text] of entries) expect(placeholders(text.vi), key).toEqual(placeholders(text.en));
  });

  it('names a copy for every kind and part the report can contain', () => {
    for (const kind of ['rule', 'skill', 'mcp-tools', 'mcp-server', 'memory', 'profile', 'handoff']) expect(BUDGET_DICT).toHaveProperty(`b.kind.${kind}`);
    for (const part of ['rules', 'skills', 'mcp', 'memory', 'handoff']) expect(BUDGET_DICT).toHaveProperty(`b.part.${part}`);
    for (const code of ['rules', 'skills', 'total', 'bundle']) expect(BUDGET_DICT).toHaveProperty(`b.warn.${code}`);
  });
});
