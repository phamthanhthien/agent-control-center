import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SkillPage } from '@/features/library/pages/SkillPage';
import { skillQueryOptions } from '@/services/queries/library/useSkillQuery';

export const Route = createFileRoute('/library/skills/$id')({
  // Only the body and files of this skill are prefetched; the switch rows load with the page.
  loader: ({ context, params }) => context.queryClient.ensureQueryData(skillQueryOptions(params.id)).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: SkillPage,
});
