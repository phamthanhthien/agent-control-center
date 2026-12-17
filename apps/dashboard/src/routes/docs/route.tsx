import { createFileRoute } from '@tanstack/react-router';
import { DocsLayoutPage } from '@/features/docs/pages/DocsLayoutPage';
import { SUBNAV_COOKIE } from '@/components/layout/subnav-cookie';
import { docsQueryOptions } from '@/services/queries/docs/useDocsQuery';

/** The sub-navigation's cookie, so a reload keeps it collapsed or expanded (apps/web reads it on the server). */
function subnavOpen(): boolean {
  return !document.cookie.split('; ').includes(`${SUBNAV_COOKIE}=false`);
}

export const Route = createFileRoute('/docs')({
  loader: ({ context }) => context.queryClient.ensureQueryData(docsQueryOptions()).catch(() => undefined),
  component: () => <DocsLayoutPage defaultOpen={subnavOpen()} />,
});
