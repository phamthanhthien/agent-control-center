import type { ComponentProps } from 'react';
import { CopyButton } from '@/components/common/CopyButton';
import type { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';

/** Copies the resume prompt of a thread. Redact names only hides what is on screen: the copy carries the real brief. */
export function ResumeButton({
  prompt,
  variant = 'default',
  size = 'default',
  className,
}: {
  prompt: string;
  variant?: ComponentProps<typeof Button>['variant'];
  size?: ComponentProps<typeof Button>['size'];
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <CopyButton text={prompt} label={t('d.h.copy')} variant={variant} size={size} className={className}>
      {t('d.h.copy')}
    </CopyButton>
  );
}
