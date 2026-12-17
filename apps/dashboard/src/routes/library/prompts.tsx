import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { PromptsPage } from '@/features/library/pages/PromptsPage';
import { promptsQueryOptions } from '@/services/queries/library/usePromptsQuery';

export const Route = createFileRoute('/library/prompts')({
  loader: ({ context }) => context.queryClient.ensureQueryData(promptsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: PromptsPage,
});
