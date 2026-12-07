'use client';

import { Suspense } from 'react';
import { usePathname } from 'next/navigation';
import { ScrollProgress } from '@acc/ui/components/scroll-progress';

function Bar() {
  // The scroll area has p-6 and a sticky element sticks inside that padding: -mt-6 and -top-6 put the bar on the first
  // pixel under the top bar, -mx-6 makes it as wide as the area.
  return <ScrollProgress className="-top-6 -mx-6 -mt-6" resetKey={usePathname()} />;
}

/** Reading progress of a docs page: tracks the dashboard's scroll area and starts over on every page. */
export function DocsScrollProgress() {
  return (
    <Suspense fallback={null}>
      <Bar />
    </Suspense>
  );
}
