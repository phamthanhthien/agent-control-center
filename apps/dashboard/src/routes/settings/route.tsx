import { createFileRoute, Outlet } from '@tanstack/react-router';
import { SETTINGS_NAV } from '@/components/layout/nav';
import { Subnav } from '@/components/layout/Subnav';
import { SUBNAV_COOKIE } from '@/components/layout/subnav-cookie';

const CONTENT = 'min-w-0 flex-1 px-9 py-6';

/** Settings (apps/web app/settings/layout.tsx): a menu on the left, the page on the right. */
export const Route = createFileRoute('/settings')({
  component: () => (
    <Subnav title="set_title" base="/settings" groups={SETTINGS_NAV} contentClassName={CONTENT} defaultOpen={subnavOpen()}>
      <Outlet />
    </Subnav>
  ),
});

/** The sub-navigation's cookie, so a reload keeps it collapsed or expanded (apps/web reads it on the server). */
function subnavOpen(): boolean {
  return !document.cookie.split('; ').includes(`${SUBNAV_COOKIE}=false`);
}
