import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { RulePage } from '@/features/library/pages/RulePage';
import { rulesQueryOptions } from '@/services/queries/library/useSwitchesQuery';
import { ruleQueryOptions } from '@/services/queries/library/useRuleQuery';

export const Route = createFileRoute('/library/rules/$id')({
  loader: ({ context, params }) =>
    Promise.all([context.queryClient.ensureQueryData(ruleQueryOptions(params.id)), context.queryClient.ensureQueryData(rulesQueryOptions())]).catch(
      () => undefined
    ),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: RulePage,
});
