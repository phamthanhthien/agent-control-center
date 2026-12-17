import type { ComponentProps, ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { Tip } from './Tip';

/** KPI link card of the dashboard pages not ported 1:1 from apps/web yet (apps/web uses StatCard). `link` is the element the card renders as (a router `<Link>`). */
export function StatLinkCard({
  label,
  value,
  sub,
  link,
  tone,
  tip,
}: {
  label: ReactNode;
  value: ReactNode;
  sub: ReactNode;
  link: ComponentProps<typeof Card>['render'];
  tone?: string;
  tip?: string;
}) {
  return (
    <Card size="flat" render={link} className="block p-4 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <p className="lbl">
        {label}
        {tip ? <Tip k={tip} /> : null}
      </p>
      <p className={`mono mt-1 text-2xl font-semibold ${tone ?? ''}`}>{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>
    </Card>
  );
}
