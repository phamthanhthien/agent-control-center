import { Outlet, createFileRoute } from '@tanstack/react-router';
import { LIBRARY_NAV } from '@/components/layout/nav';
import { Subnav } from '@/components/layout/Subnav';
import { QuickInstall } from '@/features/library/components/QuickInstall';
import { useLibraryCounts } from '@/services/queries/library/useLibraryCounts';
import { SUBNAV_COOKIE } from '@/components/layout/subnav-cookie';

const CONTENT = 'min-w-0 flex-1 px-9 pt-6 pb-28';

/** Layout of every Library page (apps/web app/library/layout.tsx): the sub-navigation on the left, the page on the right. */
export const Route = createFileRoute('/library')({
  component: LibraryLayout,
});

function LibraryLayout() {
  const counts = useLibraryCounts();
  return (
    <Subnav title="lib_title" base="/library" groups={LIBRARY_NAV} counts={counts} contentClassName={CONTENT} defaultOpen={subnavOpen()}>
      <QuickInstall />
      <Outlet />
    </Subnav>
  );
}

/** The sub-navigation's cookie, so a reload keeps it collapsed or expanded (apps/web reads it on the server). */
function subnavOpen(): boolean {
  return !document.cookie.split('; ').includes(`${SUBNAV_COOKIE}=false`);
}
