import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { MemorySettingsPage } from '@/features/memory/pages/MemorySettingsPage';
import { memorySettingsQueryOptions } from '@/services/queries/memory/useMemorySettingsQuery';

export const Route = createFileRoute('/memory/settings')({
  loader: ({ context }) => context.queryClient.ensureQueryData(memorySettingsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: MemorySettingsPage,
});
