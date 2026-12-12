import { useState, type ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { Icon } from './Icon';

/** A text button that copies `text` (the labelled variant the non-ported dashboard pages use). Copies `text` to the clipboard and shows a check for a moment. `label` is the accessible name (and the text when `children` is empty). */
export function CopyLabelButton({
  text,
  label,
  children,
  variant = 'ghost',
  size = 'icon',
  className,
}: {
  text: string;
  label: string;
  children?: React.ReactNode;
  variant?: ComponentProps<typeof Button>['variant'];
  size?: ComponentProps<typeof Button>['size'];
  className?: string;
}) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      aria-label={label}
      title={done ? t('d.h.copied') : label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      <Icon n={done ? 'check' : 'copy'} />
      {children}
    </Button>
  );
}
