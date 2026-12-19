import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { ConfigFilesPage } from '@/features/settings/pages/ConfigFilesPage';
import { configFilesQueryOptions } from '@/services/queries/settings/useConfigFilesQuery';

export const Route = createFileRoute('/settings/config-files')({
  loader: ({ context }) => context.queryClient.ensureQueryData(configFilesQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: ConfigFilesPage,
});
