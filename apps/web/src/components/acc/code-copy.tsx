'use client';

import { cn } from '@acc/ui/lib/utils';
import { CopyButton } from './copy-button';

/** Code string with copy control (audit B5). */
export function CodeCopy({ cmd, className }: { cmd: string; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2 rounded-md border bg-muted px-3 py-1.5', className)}>
      <code className="mono flex-1 truncate text-xs">{cmd}</code>
      <CopyButton text={cmd} />
    </div>
  );
}
