import { createFileRoute } from '@tanstack/react-router';
import { ComingSoonPage } from '@/features/placeholder/pages/ComingSoonPage';

/** A Settings page not migrated yet: the "coming soon" page, inside the Settings menu. */
export const Route = createFileRoute('/settings/$')({
  component: ComingSoonPage,
});
