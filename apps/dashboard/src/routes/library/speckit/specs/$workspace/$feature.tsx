import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SpecFlowPage } from '@/features/speckit/pages/SpecFlowPage';
import { acpPageQueryOptions } from '@/services/queries/acp/useAcpPageQuery';
import { specFlowQueryOptions } from '@/services/queries/speckit/useSpecFlowQuery';

export const Route = createFileRoute('/library/speckit/specs/$workspace/$feature')({
  // The open chat session lives in the URL (?session=<id>), as in apps/web. A bad value falls back to the start form.
  validateSearch: z.object({
    session: z
      .string()
      .regex(/^[\w-]{1,64}$/)
      .optional()
      .catch(undefined),
  }),
  loader: ({ context, params }) =>
    Promise.all([
      context.queryClient.ensureQueryData(specFlowQueryOptions(params.workspace, params.feature)),
      context.queryClient.ensureQueryData(acpPageQueryOptions()),
    ]).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: SpecFlowPage,
});
