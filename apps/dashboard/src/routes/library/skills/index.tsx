import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SkillsPage } from '@/features/library/pages/SkillsPage';
import { SKILLS_PAGE_SIZE, switchesQueryOptions } from '@/services/queries/library/useSwitchesQuery';

export const Route = createFileRoute('/library/skills/')({
  // The page of skills lives in the URL (?page=); a bad value falls back to the first page.
  validateSearch: z.object({ page: z.number().int().min(1).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: ({ context, deps }) =>
    context.queryClient.ensureQueryData(switchesQueryOptions((deps.page - 1) * SKILLS_PAGE_SIZE, SKILLS_PAGE_SIZE)).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={8} />,
  component: SkillsPage,
});
