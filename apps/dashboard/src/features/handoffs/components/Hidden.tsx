import type { ReactNode } from 'react';
import { useI18n } from '@/hooks/useI18n';
import { usePrefs } from '@/hooks/usePrefs';

/** Text that the "Redact names" switch hides: prompts, goals and file names. */
export function Hidden({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { redact } = usePrefs();
  if (!redact) return <>{children}</>;
  return (
    <span className="text-muted-foreground" title={t('d.h.hidden')}>
      {'\u2022\u2022\u2022\u2022'}
    </span>
  );
}
