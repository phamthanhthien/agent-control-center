import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { HealthPage } from '@/features/settings/pages/HealthPage';
import { healthReportQueryOptions } from '@/services/queries/health/useHealthReportQuery';

export const Route = createFileRoute('/settings/health')({
  loader: ({ context }) => context.queryClient.ensureQueryData(healthReportQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={4} rows={4} />,
  component: HealthPage,
});
