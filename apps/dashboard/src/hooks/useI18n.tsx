import { Fragment, useCallback, useMemo, type ReactNode } from 'react';
import { splitPlaceholders, translate, type MessageKey, type Vars } from '@/configs/i18n';
import { setPrefs, useLocale, type Locale } from './usePrefs';

/** Translation helpers for the current language. `rich` fills placeholders with React nodes (links, redacted names). */
export function useI18n() {
  const locale = useLocale();
  const t = useCallback((key: MessageKey, vars?: Vars) => translate(locale, key, vars), [locale]);
  const rich = useCallback(
    (key: MessageKey, nodes: Record<string, ReactNode>, vars?: Vars): ReactNode =>
      splitPlaceholders(translate(locale, key, vars)).map((part, i) => (
        <Fragment key={i}>{part.name && part.name in nodes ? nodes[part.name] : part.text}</Fragment>
      )),
    [locale]
  );
  return useMemo(() => ({ locale, t, rich, setLocale: (next: Locale) => setPrefs({ locale: next }) }), [locale, t, rich]);
}
