import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { BudgetSettingsPage } from '@/features/settings/pages/BudgetSettingsPage';
import { budgetThresholdsQueryOptions } from '@/services/queries/budget/useBudgetThresholdsQuery';

export const Route = createFileRoute('/settings/budget')({
  loader: ({ context }) => context.queryClient.ensureQueryData(budgetThresholdsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: BudgetSettingsPage,
});
