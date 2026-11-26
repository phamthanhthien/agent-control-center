'use client';

import { T, type ShellKey } from '@/lib/shell-dict';
import { useLocale } from '@/lib/prefs';
import type { Locale } from '@/lib/i18n';

export type Text = { en: string; vi: string };
export type Dict = Record<string, Text>;

/** Shell string (shell.js `t()`), falls back to English then the key. */
export function useT() {
  const lang = useLocale();
  return (k: ShellKey | string) => (T[lang] as Record<string, string>)[k] ?? (T.en as Record<string, string>)[k] ?? k;
}

export function pick(text: Text | undefined, lang: Locale, fallback = ''): string {
  return text ? (text[lang] ?? text.en) : fallback;
}

/** Page string (`data-t`). Renders the dictionary entry in the current language; HTML allowed (static dictionaries only). */
export function L({
  t,
  as: As = 'span',
  className,
}: {
  t: Text;
  as?: 'span' | 'p' | 'th' | 'td' | 'h1' | 'h2' | 'h3' | 'b' | 'dt' | 'dd' | 'li' | 'label' | 'div';
  className?: string;
}) {
  const lang = useLocale();
  return <As className={className} dangerouslySetInnerHTML={{ __html: pick(t, lang) }} />;
}

/** Inline hint under a card title (`data-hint`): `text-xs text-muted-foreground` unless the mockup gives other classes. */
export function HintLine({ t, className = 'text-xs text-muted-foreground' }: { t: Text; className?: string }) {
  return <L t={t} as="p" className={className} />;
}
