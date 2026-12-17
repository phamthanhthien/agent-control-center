import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { agentsSearchSchema } from '@/features/agents/lib/agents-search';
import { AgentsPage } from '@/features/agents/pages/AgentsPage';
import { acpPageQueryOptions } from '@/services/queries/acp/useAcpPageQuery';
import { acpStateQueryOptions } from '@/services/queries/acp/useAcpStateQuery';

export const Route = createFileRoute('/console')({
  // The open session lives in the URL (?session=<id>&archived=1), the same as apps/web's /console.
  validateSearch: agentsSearchSchema,
  loaderDeps: ({ search }) => ({ session: search.session }),
  loader: ({ context, deps }) =>
    Promise.all([
      context.queryClient.ensureQueryData(acpPageQueryOptions()),
      deps.session ? context.queryClient.ensureQueryData(acpStateQueryOptions(deps.session)) : undefined,
    ]).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={8} />,
  component: AgentsPage,
});
