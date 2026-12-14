import { fillConfirm } from '@/components/common/Confirm';
import { useLocale } from '@/hooks/usePrefs';
import { pick } from '@/hooks/useT';
import { INSTALL_DICT, type InstallKey } from '../install-dict';

/** `t('in.title')` or `t('in.remove.title', { key })` of the quick-install copy, in the current language. */
export function useInstallText() {
  const lang = useLocale();
  return (key: InstallKey, vars: Record<string, string | number | undefined> = {}): string =>
    fillConfirm(
      pick(INSTALL_DICT[key], lang),
      Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, value === undefined ? undefined : String(value)]))
    );
}
