import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { MorphStateIcon } from './MorphStateIcon';
import { useT } from '@/hooks/useT';

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className={className}
      aria-label={t('copy')}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      <MorphStateIcon off="copy" on="tick" state={done} />
    </Button>
  );
}
