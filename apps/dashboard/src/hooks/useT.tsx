import { T, type ShellKey } from '@/lib/i18n/shell-dict';
import { V, type V4Key } from '@/lib/i18n/v4';
import { useLocale } from '@/hooks/usePrefs';
import type { Locale } from '@/lib/i18n/locale';

export type Text = { en: string; vi: string };
export type Dict = Record<string, Text>;

/** Shell string (shell.js `t()`), falls back to English then the key. */
export function useT() {
  const lang = useLocale();
  return (k: ShellKey | V4Key | string) => {
    const extra = (V as Record<string, Text>)[k];
    return (T[lang] as Record<string, string>)[k] ?? extra?.[lang] ?? (T.en as Record<string, string>)[k] ?? extra?.en ?? k;
  };
}

/** New copy from lib/dict/v4.ts with `{x}` placeholders. A missing key is a type error. */
export function useV() {
  const lang = useLocale();
  return (k: V4Key, vars: Record<string, string | number> = {}) =>
    (V[k][lang] ?? V[k].en).replace(/\{(\w+)\}/g, (_m, name: string) => String(vars[name] ?? `{${name}}`));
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
