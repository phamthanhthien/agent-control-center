import { createFileRoute, Outlet } from '@tanstack/react-router';
import { Subnav } from '@/components/common/Subnav';
import { SETTINGS_NAV } from '@/features/settings/lib/settings-nav';

/** Settings: a menu on the left, the page on the right. */
export const Route = createFileRoute('/settings')({
  component: () => (
    <Subnav title="v.set_title" groups={SETTINGS_NAV}>
      <Outlet />
    </Subnav>
  ),
});
