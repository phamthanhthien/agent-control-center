import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { AboutPage } from '@/features/settings/pages/AboutPage';
import { systemQueryOptions } from '@/services/queries/settings/useSystemQuery';

export const Route = createFileRoute('/settings/about')({
  loader: ({ context }) => context.queryClient.ensureQueryData(systemQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: AboutPage,
});
