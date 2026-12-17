import { MorphIcon as BaseMorphIcon, type IconInput } from 'morphicons/react';
import { svgToIcon } from 'morphicons/adapters';
import { ICONS, type IconName } from './icon-paths';

/**
 * Path data for the states that `icon-paths.ts` (generated from the design source) has no icon for: sort arrows and
 * the sub-navigation toggle. Same 24px grid and stroke as the ACC icons (lucide geometry).
 */
const EXTRA = {
  sortasc: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  sortdesc: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  sortnone: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  panelclose: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/>',
  panelopen: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/>',
  chevup: '<path d="m18 15-6-6-6 6"/>',
} as const;

export type MorphName = IconName | keyof typeof EXTRA;

/** Same stroke settings as `Icon`, so ACC path data morphs with the look it has today. */
const SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">';

function markup(name: MorphName): string {
  return name in EXTRA ? EXTRA[name as keyof typeof EXTRA] : ICONS[name as IconName];
}

const cache = new Map<MorphName, IconInput | null>();

/** The morphicons geometry of an icon, or null when it cannot read the path data (the caller then draws it plainly). */
export function toMorph(name: MorphName): IconInput | null {
  if (cache.has(name)) return cache.get(name) ?? null;
  let parsed: IconInput | null = null;
  try {
    parsed = svgToIcon(`${SVG_OPEN}${markup(name)}</svg>`);
  } catch {
    parsed = null;
  }
  cache.set(name, parsed);
  return parsed;
}

/** The plain icon, for names morphicons cannot read. */
function StaticIcon({ n, className }: { n: MorphName; className: string }) {
  return (
    <svg
      className={`i ${className}`.trim()}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: markup(n) }}
    />
  );
}

/**
 * An `Icon` that morphs into the next icon whenever `n` changes (sort arrows, play/stop, panel toggles). Size comes
 * from the `i` class like `Icon`; the spring follows the OS reduced-motion setting and becomes an instant swap under
 * it. Falls back to the plain icon when morphicons cannot read the path data.
 */
export function MorphIcon({ n, className = '' }: { n: MorphName; className?: string }) {
  const icon = toMorph(n);
  if (!icon) return <StaticIcon n={n} className={className} />;
  return <BaseMorphIcon icon={icon} className={`i ${className}`.trim()} strokeWidth={1.75} reducedMotion="user" />;
}
