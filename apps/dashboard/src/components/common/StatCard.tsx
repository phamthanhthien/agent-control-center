import { Card } from '@/components/ui/card';
import type { ReactNode } from 'react';
import { AppLink as Link } from './AppLink';
import { Tip } from './Tip';

/**
 * KPI / stat link card (audit B4).
 * Overview keeps `KpiNumber` for animated numbers; this covers the sessions-style card.
 */
export function StatCard({
  label,
  value,
  sub,
  href,
  tone,
  tip,
  live = false,
}: {
  label: ReactNode;
  value: ReactNode;
  sub: ReactNode;
  href: string;
  tone?: string;
  tip?: string;
  /** Shows a pulsing dot before sub (something is running now). */
  live?: boolean;
}) {
  return (
    <Card
      size="flat"
      render={<Link href={href} />}
      className="block px-4 py-3.5 transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <p className="lbl">
        {label}
        {tip ? <Tip k={tip} /> : null}
      </p>
      <p className={`mono mt-1.5 text-2xl leading-tight font-semibold tabular-nums ${tone ?? ''}`}>{value}</p>
      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        {live ? <span aria-hidden="true" className="pulse size-1.5 shrink-0 rounded-full bg-running" /> : null}
        <span className="truncate">{sub}</span>
      </p>
    </Card>
  );
}
