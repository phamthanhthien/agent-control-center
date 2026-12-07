'use client';

import { Suspense } from 'react';
import { usePathname } from 'next/navigation';
import { ScrollProgress } from '@acc/ui/components/scroll-progress';

function Bar() {
  // Fixed at the bottom edge of the scroll area, from the right edge of the sub-nav to the right edge of the area.
  return <ScrollProgress startAfter="[data-slot=subnav]" resetKey={usePathname()} />;
}

/** Reading progress of a docs page: tracks the dashboard's scroll area and starts over on every page. */
export function DocsScrollProgress() {
  return (
    <Suspense fallback={null}>
      <Bar />
    </Suspense>
  );
}
