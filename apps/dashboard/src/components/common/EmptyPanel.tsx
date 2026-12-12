import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { CodeCopy } from './CodeCopy';
import { Icon, type IconName } from './Icon';

/** The empty panel of the dashboard pages not ported 1:1 from apps/web yet (apps/web uses EmptyState). A page or panel with nothing to show: an icon, what is missing, how to fix it, and an optional command to copy. */
export function EmptyPanel({
  icon,
  title,
  text,
  cli,
  children,
  className,
}: {
  icon: IconName;
  title: ReactNode;
  text?: ReactNode;
  cli?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <Card size="flat" className={cn('px-6 py-10 text-center', className)}>
      <span className="mx-auto grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
        <Icon n={icon} />
      </span>
      <h2 className="mt-3 text-[15px] font-semibold">{title}</h2>
      {text ? <p className="mx-auto mt-1 max-w-lg text-[13px] text-muted-foreground">{text}</p> : null}
      {cli ? <CodeCopy cmd={cli} className="mx-auto mt-4 max-w-md py-2 text-left" /> : null}
      {children ? <div className="mt-4 flex justify-center gap-2">{children}</div> : null}
    </Card>
  );
}
