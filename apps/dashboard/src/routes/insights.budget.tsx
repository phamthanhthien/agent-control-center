import { createFileRoute, redirect } from '@tanstack/react-router';

/** 0.1.1 served the budget limits at /insights/budget; they now live under Settings. */
export const Route = createFileRoute('/insights/budget')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/budget', replace: true });
  },
});
