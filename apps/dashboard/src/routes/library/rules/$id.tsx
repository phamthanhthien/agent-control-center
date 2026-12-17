import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { RulePage } from '@/features/library/pages/RulePage';
import { ruleQueryOptions } from '@/services/queries/library/useRuleQuery';

export const Route = createFileRoute('/library/rules/$id')({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(ruleQueryOptions(params.id)).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: RulePage,
});
