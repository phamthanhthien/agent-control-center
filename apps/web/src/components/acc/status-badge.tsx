'use client';

import type { ReactNode } from 'react';
import { Badge, badgeVariants, type BadgeVariant } from '@acc/ui/components/badge';
import { cn } from '@acc/ui/lib/utils';
import { Tip } from './tip';

/** Status kinds that match legacy `.chip.st-*` / Badge status variants. */
export type StatusKind = Extract<BadgeVariant, 'synced' | 'drift' | 'error' | 'disabled' | 'running' | 'primary'>;

export function StatusBadge({
  kind,
  tip,
  className,
  children,
  title,
  role,
}: {
  kind: StatusKind;
  /** Glossary tip key; when set, styles apply on the Tip trigger (same as legacy `className="chip st-*"`). */
  tip?: string;
  className?: string;
  children: ReactNode;
  title?: string;
  role?: React.AriaRole;
}) {
  if (tip) {
    return (
      <Tip k={tip} className={cn(badgeVariants({ variant: kind, size: 'default' }), className)}>
        {children}
      </Tip>
    );
  }
  return (
    <Badge variant={kind} size="default" className={className} title={title} role={role}>
      {children}
    </Badge>
  );
}
