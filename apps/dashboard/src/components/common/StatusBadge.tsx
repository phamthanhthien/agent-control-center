import type { ReactNode } from 'react';
import { Badge, badgeVariants, type BadgeVariant } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { Tip } from './Tip';

export type StatusKind = Extract<BadgeVariant, 'synced' | 'drift' | 'error' | 'disabled' | 'running' | 'primary'>;

/** Status chip. With `tip`, the chip is also the glossary tooltip trigger. */
export function StatusBadge({
  kind,
  tip,
  className,
  children,
  title,
  role,
}: {
  kind: StatusKind;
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
