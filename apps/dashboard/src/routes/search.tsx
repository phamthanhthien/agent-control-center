import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { ListFallback } from '@/components/common/PageFallback';
import { SearchPage } from '@/features/search/pages/SearchPage';
import { searchQueryOptions } from '@/services/queries/shell/useSearchQuery';

export const Route = createFileRoute('/search')({
  validateSearch: z.object({ q: z.string().optional().catch(undefined) }),
  loader: ({ context }) => context.queryClient.ensureQueryData(searchQueryOptions()).catch(() => undefined),
  pendingComponent: () => <ListFallback />,
  component: SearchPage,
});
