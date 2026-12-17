import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { memorySearchSchema, toMemoryQuery } from '@/features/memory/lib/memory-search';
import { MemoryPage } from '@/features/memory/pages/MemoryPage';
import { memoryListQueryOptions } from '@/services/queries/memory/useMemoryListQuery';

export const Route = createFileRoute('/memory/')({
  // Tab, filters and the page live in the URL (?tab=&repo=&type=&q=&page=), validated here.
  validateSearch: memorySearchSchema,
  loaderDeps: ({ search }) => ({ query: toMemoryQuery(search) }),
  // Prefetch on hover and on entry; a failed read is shown by the page, not thrown here.
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(memoryListQueryOptions(deps.query)).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={8} />,
  component: MemoryPage,
});
