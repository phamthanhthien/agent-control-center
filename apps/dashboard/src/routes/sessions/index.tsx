import { createFileRoute } from '@tanstack/react-router';
import { ListFallback } from '@/components/common/PageFallback';
import { toSessionsQuery, sessionsSearchSchema } from '@/features/sessions/lib/sessions-search';
import { SessionsPage } from '@/features/sessions/pages/SessionsPage';
import { hookHealthQueryOptions } from '@/services/queries/sessions/useHookHealthQuery';
import { sessionsQueryOptions } from '@/services/queries/sessions/useSessionsQuery';

export const Route = createFileRoute('/sessions/')({
  // Filters, the page, its size and the order live in the URL (?repo=&tool=&range=&page=&size=&sort=&dir=), validated here.
  validateSearch: sessionsSearchSchema,
  loaderDeps: ({ search }) => ({ query: toSessionsQuery(search) }),
  loader: ({ context, deps }) =>
    Promise.all([context.queryClient.ensureQueryData(sessionsQueryOptions(deps.query)), context.queryClient.ensureQueryData(hookHealthQueryOptions())]).catch(
      () => undefined
    ),
  pendingComponent: () => <ListFallback rows={8} />,
  component: SessionsPage,
});
