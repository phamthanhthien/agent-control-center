import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import { AppShell } from '@/app/AppShell';
import type { RouterContext } from '@/app/router';
import { NotFoundPage } from '@/features/placeholder/pages/NotFoundPage';

export const Route = createRootRouteWithContext<RouterContext>()({
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
  notFoundComponent: NotFoundPage,
});
