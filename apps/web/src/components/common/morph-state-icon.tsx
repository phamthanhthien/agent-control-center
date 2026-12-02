'use client';

import { useMemo } from 'react';
import { MorphIcon } from 'morphicons/react';
import { svgToIcon } from 'morphicons/adapters';
import type { IconInput } from 'morphicons/react';
import { ICONS, type IconName } from './icon-paths';
import { Icon } from './icon';

/** Same stroke settings as `Icon`, so ACC path data morphs with the look it has today. */
const SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">';

const cache = new Map<IconName, IconInput | null>();

function toMorph(name: IconName): IconInput | null {
  if (cache.has(name)) return cache.get(name) ?? null;
  let parsed: IconInput | null = null;
  try {
    parsed = svgToIcon(`${SVG_OPEN}${ICONS[name]}</svg>`);
  } catch {
    parsed = null;
  }
  cache.set(name, parsed);
  return parsed;
}

/**
 * An `Icon` that morphs between two ACC icons when `state` flips (for example copy -> tick).
 * Size comes from the `i` class like `Icon`; motion follows the OS reduced-motion setting.
 * Falls back to the plain `Icon` when morphicons cannot read one of the two paths.
 */
export function MorphStateIcon({ off, on, state, className = '' }: { off: IconName; on: IconName; state: boolean; className?: string }) {
  const pair = useMemo(() => {
    const a = toMorph(off);
    const b = toMorph(on);
    return a && b ? { a, b } : null;
  }, [off, on]);
  if (!pair) return <Icon n={state ? on : off} className={className} />;
  return <MorphIcon icon={state ? pair.b : pair.a} className={`i ${className}`.trim()} strokeWidth={1.75} reducedMotion="user" />;
}
