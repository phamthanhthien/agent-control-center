import { describe, expect, it } from 'vitest';
import { AUDIT_DICT } from './audit-dict';
import { VERDICTS } from './lib/audit';

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();

describe('rules audit dictionary', () => {
  const entries = Object.entries(AUDIT_DICT) as [string, { en: string; vi: string }][];

  it('has English and Vietnamese copy for every key', () => {
    for (const [key, text] of entries) {
      expect(text.en.trim().length, `${key} en`).toBeGreaterThan(0);
      expect(text.vi.trim().length, `${key} vi`).toBeGreaterThan(0);
    }
  });

  it('uses the same placeholders in both languages', () => {
    for (const [key, text] of entries) expect(placeholders(text.vi), key).toEqual(placeholders(text.en));
  });

  it('names a label and a hint for every verdict, a status and a correction method', () => {
    for (const verdict of VERDICTS) {
      expect(AUDIT_DICT).toHaveProperty(`au.verdict.${verdict}`);
      expect(AUDIT_DICT).toHaveProperty(`au.verdict.${verdict}.h`);
    }
    for (const status of ['accepted', 'done', 'dismissed']) expect(AUDIT_DICT).toHaveProperty(`au.status.${status}`);
    for (const method of ['tool', 'prompt', 'detected']) expect(AUDIT_DICT).toHaveProperty(`au.corr.method.${method}`);
  });
});
