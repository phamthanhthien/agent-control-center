import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { insightsSearchSchema, toRangeParams } from '@/features/insights/lib/insights-search';
import { InsightsPage } from '@/features/insights/pages/InsightsPage';
import { resolveUsageRange } from '@/lib/usage-range';
import { insightsQueryOptions } from '@/services/queries/insights/useInsightsQuery';

export const Route = createFileRoute('/insights')({
  // The range lives in the URL (?range=today|7|30|90 or ?from=&to=), validated here.
  validateSearch: insightsSearchSchema,
  loaderDeps: ({ search }) => ({ range: resolveUsageRange(toRangeParams(search)) }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(insightsQueryOptions(deps.range)).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={4} rows={4} />,
  component: InsightsPage,
});
