'use client';

import { useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { MorphStateIcon } from './morph-state-icon';
import { useT } from '@/lib/i18n/use-i18n';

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
