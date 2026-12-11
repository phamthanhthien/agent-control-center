import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { toSessionsQuery, sessionsSearchSchema } from '@/features/sessions/lib/sessions-search';
import { SessionsPage } from '@/features/sessions/pages/SessionsPage';
import { hookHealthQueryOptions } from '@/services/queries/sessions/useHookHealthQuery';
import { sessionsQueryOptions } from '@/services/queries/sessions/useSessionsQuery';

export const Route = createFileRoute('/sessions')({
  // Filters and the page live in the URL (?repo=&tool=&range=&page=), validated here.
  validateSearch: sessionsSearchSchema,
  loaderDeps: ({ search }) => ({ query: toSessionsQuery(search) }),
  loader: ({ context, deps }) =>
    Promise.all([context.queryClient.ensureQueryData(sessionsQueryOptions(deps.query)), context.queryClient.ensureQueryData(hookHealthQueryOptions())]).catch(
      () => undefined
    ),
  pendingComponent: () => <PageSkeleton cards={4} rows={6} />,
  component: SessionsPage,
});
