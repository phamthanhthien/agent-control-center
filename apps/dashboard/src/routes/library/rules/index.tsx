import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { rulesSearchSchema } from '@/features/library/lib/rules-search';
import { RulesPage } from '@/features/library/pages/RulesPage';
import { allSwitchesQueryOptions } from '@/services/queries/library/useSwitchesQuery';

export const Route = createFileRoute('/library/rules/')({
  // The open tab lives in the URL (?tab=audit), validated here.
  validateSearch: rulesSearchSchema,
  loader: ({ context }) => context.queryClient.ensureQueryData(allSwitchesQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={8} />,
  component: RulesPage,
});
