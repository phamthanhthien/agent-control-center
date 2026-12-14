import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { TrashPage } from '@/features/library/pages/TrashPage';
import { trashQueryOptions } from '@/services/queries/library/useTrashQuery';

export const Route = createFileRoute('/library/trash')({
  loader: ({ context }) => context.queryClient.ensureQueryData(trashQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: TrashPage,
});
