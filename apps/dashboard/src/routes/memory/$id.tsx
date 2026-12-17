import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { MemoryItemPage } from '@/features/memory/pages/MemoryItemPage';
import { memoryItemQueryOptions } from '@/services/queries/memory/useMemoryItemQuery';

export const Route = createFileRoute('/memory/$id')({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(memoryItemQueryOptions(params.id)).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: MemoryItemPage,
});
