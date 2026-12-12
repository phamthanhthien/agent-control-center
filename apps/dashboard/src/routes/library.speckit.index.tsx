import { createFileRoute, redirect } from '@tanstack/react-router';

/** `/library/speckit` was the Spec Kit entry in apps/web's sidebar; the preset page is its first tab. */
export const Route = createFileRoute('/library/speckit/')({
  beforeLoad: () => {
    throw redirect({ to: '/library/speckit/preset', replace: true });
  },
});
