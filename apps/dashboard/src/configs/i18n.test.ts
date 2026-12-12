import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import vi from './locales/vi.json';
import { splitPlaceholders, translate } from './i18n';

const SRC = path.resolve(import.meta.dirname, '..');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) sources(full, out);
    else if (/\.tsx?$/.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.gen.ts')) out.push(full);
  }
  return out;
}

describe('dashboard copy', () => {
  it('has the same keys in English and Vietnamese, none empty', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
    for (const [key, text] of [...Object.entries(en), ...Object.entries(vi)]) expect(text, key).not.toBe('');
  });

  // Only the files that read this copy. Components ported 1:1 from apps/web read its dictionaries (src/lib/i18n) instead.
  it('has every literal key the source code uses', () => {
    const missing: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8');
      if (!/from '@\/(hooks\/useI18n|configs\/i18n)'|from '\.\/i18n'/.test(text)) continue;
      for (const match of text.matchAll(/'((?:v|s|m|t|d|tip|i|b)\.[A-Za-z0-9_.]+)'/g)) {
        const key = match[1] as string;
        if (!(key in en)) missing.push(`${path.relative(SRC, file)}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('has the keys the pages build from a value (spec stages, range presets, status filters)', () => {
    const keys = [
      ...['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge', 'done'].map((stage) => `d.sk.stage.${stage}`),
      ...['today', '7', '30', '90'].map((preset) => `i.r.${preset}`),
      ...['all', 'drift', 'synced', 'disabled'].map((status) => `m.ws.f.${status}`),
      ...['sort.drift', 'sort.name', 'sort.sync'].map((sort) => `m.ws.${sort}`),
    ];
    for (const key of keys) {
      expect(key in en, key).toBe(true);
      expect(key in vi, key).toBe(true);
    }
  });

  it('fills placeholders and falls back to English, then the key', () => {
    expect(translate('en', 'v.ov_needs_n', { n: 3 })).toContain('3');
    expect(translate('vi', 'd.soon.open')).toBe(vi['d.soon.open']);
    expect(translate('vi', 'no.such.key')).toBe('no.such.key');
    expect(translate('en', 'v.ov_sub', { n: 2 })).toContain('{machine}');
  });

  it('splits text on placeholders for React nodes', () => {
    expect(splitPlaceholders('a {ws} b')).toEqual([
      { text: 'a ', name: null },
      { text: '{ws}', name: 'ws' },
      { text: ' b', name: null },
    ]);
  });
});
