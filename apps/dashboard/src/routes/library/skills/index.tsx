import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SkillsPage } from '@/features/library/pages/SkillsPage';
import { allSwitchesQueryOptions } from '@/services/queries/library/useSwitchesQuery';

export const Route = createFileRoute('/library/skills/')({
  loader: ({ context }) => context.queryClient.ensureQueryData(allSwitchesQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={8} />,
  component: SkillsPage,
});
