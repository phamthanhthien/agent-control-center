import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { HomesPage } from '@/features/settings/pages/HomesPage';
import { homesQueryOptions } from '@/services/queries/homes/useHomesQuery';

export const Route = createFileRoute('/settings/homes')({
  loader: ({ context }) => context.queryClient.ensureQueryData(homesQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={2} rows={3} />,
  component: HomesPage,
});
