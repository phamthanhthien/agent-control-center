'use client';

import { Card } from '@acc/ui/components/card';
import type { ReactNode } from 'react';
import { Icon, type IconName } from './icon';
import { CodeCopy } from './code-copy';

/** Shared empty / info state card (audit B3). */
export function EmptyState({
  icon,
  tone,
  title,
  text,
  cli,
  action,
  className = 'grid place-items-center gap-2 px-6 py-8 text-center',
}: {
  icon: IconName;
  tone: string;
  title: ReactNode;
  text: ReactNode;
  cli?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <Card size="flat" className={className}>
      <span className={`grid size-11 place-items-center rounded-full ${tone}`}>
        <Icon n={icon} className="size-6" />
      </span>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      <p className="max-w-sm text-[13px] text-muted-foreground">{text}</p>
      {cli ? <CodeCopy cmd={cli} className="mt-1" /> : null}
      {action ? <div className="mt-1 flex gap-2">{action}</div> : null}
    </Card>
  );
}
