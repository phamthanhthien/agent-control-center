import { MorphIcon, type MorphName } from './MorphIcon';

/**
 * An `Icon` that morphs between two ACC icons when `state` flips (for example copy -> tick, chevron right -> down).
 * Size comes from the `i` class like `Icon`; motion follows the OS reduced-motion setting.
 * Falls back to the plain icon when morphicons cannot read one of the two paths.
 */
export function MorphStateIcon({ off, on, state, className = '' }: { off: MorphName; on: MorphName; state: boolean; className?: string }) {
  return <MorphIcon n={state ? on : off} className={className} />;
}
