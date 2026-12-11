import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { RepoMemoryPage } from '@/features/memory/pages/RepoMemoryPage';
import { repoMemoryQueryOptions } from '@/services/queries/memory/useRepoMemoryQuery';

export const Route = createFileRoute('/memory/repos/$id')({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(repoMemoryQueryOptions(params.id)).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={3} rows={5} />,
  component: RepoMemoryPage,
});
