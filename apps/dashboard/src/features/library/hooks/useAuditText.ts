import { fillConfirm } from '@/components/common/Confirm';
import { useLocale } from '@/hooks/usePrefs';
import { pick } from '@/hooks/useT';
import { AUDIT_DICT, type AuditKey } from '../audit-dict';

/** `t('au.title')` or `t('au.checked', { when })` of the rules audit copy, in the current language. */
export function useAuditText() {
  const lang = useLocale();
  return (key: AuditKey, vars: Record<string, string | number | undefined> = {}): string =>
    fillConfirm(
      pick(AUDIT_DICT[key], lang),
      Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, value === undefined ? undefined : String(value)]))
    );
}
