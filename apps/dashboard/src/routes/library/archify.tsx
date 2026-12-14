import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { ArchifyPage } from '@/features/library/pages/ArchifyPage';
import { archifyQueryOptions } from '@/services/queries/archify/useArchifyQuery';

export const Route = createFileRoute('/library/archify')({
  // The workspace shown lives in the URL (?repo=<id>), as in apps/web. A bad value falls back to the overview.
  validateSearch: z.object({ repo: z.string().max(120).optional().catch(undefined) }),
  loader: ({ context }) => context.queryClient.ensureQueryData(archifyQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: ArchifyPage,
});
