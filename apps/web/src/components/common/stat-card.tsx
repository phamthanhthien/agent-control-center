'use client';

import { Card } from '@acc/ui/components/card';
import type { ReactNode } from 'react';
import { Tip } from './tip';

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
}: {
  label: ReactNode;
  value: ReactNode;
  sub: ReactNode;
  href: string;
  tone?: string;
  tip?: string;
}) {
  return (
    <Card
      size="flat"
      render={<a href={href} />}
      className="block p-4 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <p className="lbl">
        {label}
        {tip ? <Tip k={tip} /> : null}
      </p>
      <p className={`mono mt-1 text-2xl font-semibold ${tone ?? ''}`}>{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>
    </Card>
  );
}
