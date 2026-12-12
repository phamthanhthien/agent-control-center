import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import { Icon } from './Icon';

/** A command with a copy button (apps/web `CodeCopy`). */
export function CodeCopy({ cmd, className }: { cmd: string; className?: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <div className={cn('flex items-center gap-2 rounded-md border bg-muted px-3 py-1.5', className)}>
      <code className="mono flex-1 truncate text-xs">{cmd}</code>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={t('t.copy')}
        onClick={() => {
          void navigator.clipboard?.writeText(cmd).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1200);
          });
        }}
      >
        <Icon n={done ? 'check' : 'copy'} />
      </Button>
    </div>
  );
}
