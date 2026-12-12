import { ScrollProgress } from '@/components/ui/scroll-progress';
import { usePathname } from '@/hooks/useAppRouter';

/** Reading progress of a docs page: tracks the dashboard's scroll area and starts over on every page. */
export function DocsScrollProgress() {
  // Fixed at the bottom edge of the scroll area, from the right edge of the sub-nav to the right edge of the area.
  return <ScrollProgress startAfter="[data-slot=subnav]" resetKey={usePathname()} />;
}
