import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SystemPage } from '@/features/settings/pages/SystemPage';
import { systemQueryOptions } from '@/services/queries/settings/useSystemQuery';

export const Route = createFileRoute('/settings/system')({
  loader: ({ context }) => context.queryClient.ensureQueryData(systemQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: SystemPage,
});
