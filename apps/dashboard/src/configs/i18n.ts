import en from './locales/en.json';
import vi from './locales/vi.json';
import type { Locale } from '@/hooks/usePrefs';

/*
 * Copy for the dashboard, in English and Vietnamese. The texts were taken from the apps/web dictionaries (one key
 * per entry, prefixed with the source: `v.` v4, `s.` sessions, `m.` repo, `t.` shell, `tip.` glossary) plus `d.` for
 * text only this app has. Both files must hold the same keys (src/configs/i18n.test.ts).
 */

export type MessageKey = keyof typeof en;
export type Vars = Record<string, string | number>;

export const messages: Record<Locale, Record<string, string>> = { en, vi };

/** The text of `key` in `locale` (English, then the key itself, as fallbacks) with `{name}` placeholders filled. */
export function translate(locale: Locale, key: string, vars: Vars = {}): string {
  const text = messages[locale][key] ?? messages.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** Split translated text on `{name}` placeholders, for callers that put React nodes in them. */
export function splitPlaceholders(text: string): { text: string; name: string | null }[] {
  return text
    .split(/(\{\w+\})/)
    .filter((part) => part !== '')
    .map((part) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1] ?? null;
      return { text: part, name };
    });
}
