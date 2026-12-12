import type { ReactNode } from 'react';

/** Page title row: heading and sub line on the left, actions on the right. */
export function PageHeader({ title, sub, actions, size = 'lg' }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; size?: 'lg' | 'md' }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className={size === 'lg' ? 'text-2xl font-semibold tracking-tight' : 'text-xl font-semibold'}>{title}</h1>
        {sub ? <div className="mt-1 text-[13px] text-muted-foreground">{sub}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
