'use client';

import { CountingNumber } from '@animate-ui/react/primitives/texts/counting-number';

/**
 * KPI value (design-system.md §6.2): renders the real number immediately and counts to the new value
 * only when it changes. Jumps straight to the value under reduced motion.
 */
export function KpiNumber({ value, className }: { value: number; className?: string }) {
  return (
    <span className={className}>
      <CountingNumber number={value} initiallyStable transition={{ stiffness: 90, damping: 30 }} />
    </span>
  );
}
