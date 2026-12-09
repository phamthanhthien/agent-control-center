import { ICONS, type IconName } from './icon-paths';

/** Shell icon (from docs/design/source/shell.js): 24px viewBox, stroke 1.75, class "i" = 16px unless overridden. */
export function Icon({ n, className = '' }: { n: IconName; className?: string }) {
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
      dangerouslySetInnerHTML={{ __html: ICONS[n] }}
    />
  );
}

export type { IconName };
