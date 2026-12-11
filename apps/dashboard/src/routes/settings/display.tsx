import { createFileRoute } from '@tanstack/react-router';
import { DisplayPage } from '@/features/settings/pages/DisplayPage';

export const Route = createFileRoute('/settings/display')({
  component: DisplayPage,
});
