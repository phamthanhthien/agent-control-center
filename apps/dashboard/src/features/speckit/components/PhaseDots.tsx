import type { SpeckitSpecRow } from '@/services/api/integrations-types';
import { SPEC_STAGES } from '../lib/speckit';

const DOT: Record<'d' | 'r' | '', string> = {
  d: 'border-synced bg-synced',
  r: 'border-running bg-running/40',
  '': 'border-disabled',
};

/** One dot per Spec Kit stage: filled when done, half filled while running, hollow when not started. */
export function PhaseDots({ phases }: { phases: SpeckitSpecRow['phases'] }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {phases.map((phase, index) => (
        <i key={index} className={`inline-block size-2.5 rounded-full border-[1.5px] ${DOT[phase]}`} title={SPEC_STAGES[index]} />
      ))}
    </span>
  );
}
