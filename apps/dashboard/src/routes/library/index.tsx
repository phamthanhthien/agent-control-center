import { createFileRoute, redirect } from '@tanstack/react-router';

/** `/library` is the rules list. */
export const Route = createFileRoute('/library/')({
  beforeLoad: () => {
    throw redirect({ to: '/library/rules', replace: true });
  },
});
