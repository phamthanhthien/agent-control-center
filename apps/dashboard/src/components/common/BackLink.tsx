import { AppLink as Link } from '@/components/common/AppLink';
import { Suspense } from 'react';
import { usePathname } from '@/hooks/useAppRouter';
import { useT } from '@/hooks/useT';
import { Icon } from './Icon';
import { routeMeta } from '@/components/layout/nav';

/** "← Back to …" link shell.js inserts before the h1 of a detail page. */
export function BackLink() {
  return (
    <Suspense fallback={null}>
      <BackLinkInner />
    </Suspense>
  );
}

function BackLinkInner() {
  const t = useT();
  const back = routeMeta(usePathname()).back;
  if (!back) return null;
  return (
    <Link
      href={back[1]}
      transitionTypes={['nav-back']}
      data-back
      className="mb-1 flex w-fit items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Icon n="arrow" className="size-3.5 rotate-180" />
      {t(back[0])}
    </Link>
  );
}
