import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { InstalledPage } from '@/features/library/pages/InstalledPage';
import { installedQueryOptions } from '@/services/queries/library/useInstalledQuery';

export const Route = createFileRoute('/library/installed')({
  loader: ({ context }) => context.queryClient.ensureQueryData(installedQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: InstalledPage,
});
