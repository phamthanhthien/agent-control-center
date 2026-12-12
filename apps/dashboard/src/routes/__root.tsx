import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import { AppShell } from '@/app/AppShell';
import type { RouterContext } from '@/app/router';
import { ComingSoonPage } from '@/features/placeholder/pages/ComingSoonPage';

export const Route = createRootRouteWithContext<RouterContext>()({
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
  notFoundComponent: ComingSoonPage,
});
