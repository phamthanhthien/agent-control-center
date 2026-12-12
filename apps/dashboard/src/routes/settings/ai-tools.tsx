import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { TargetsPage } from '@/features/settings/pages/TargetsPage';
import { targetsQueryOptions } from '@/services/queries/integrations/useTargetsQuery';

export const Route = createFileRoute('/settings/ai-tools')({
  loader: ({ context }) => context.queryClient.ensureQueryData(targetsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={6} rows={3} />,
  component: TargetsPage,
});
