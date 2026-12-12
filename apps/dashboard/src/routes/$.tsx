import { createFileRoute } from '@tanstack/react-router';
import { ComingSoonPage } from '@/features/placeholder/pages/ComingSoonPage';

/** Every page not migrated yet: a clean placeholder with a link to the same page in the legacy dashboard. */
export const Route = createFileRoute('/$')({
  component: ComingSoonPage,
});
