'use client';

import { CountingNumber } from '@animate-ui/react/primitives/texts/counting-number';

/** KPI value that counts up to its number once. Jumps straight to the value under reduced motion. */
export function KpiNumber({ value, className }: { value: number; className?: string }) {
  return (
    <span className={className}>
      <CountingNumber number={value} transition={{ stiffness: 90, damping: 30 }} />
    </span>
  );
}
