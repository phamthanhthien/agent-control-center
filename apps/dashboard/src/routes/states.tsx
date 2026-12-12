import { createFileRoute } from '@tanstack/react-router';
import { StatesPage } from '@/features/states/pages/StatesPage';

export const Route = createFileRoute('/states')({
  component: StatesPage,
});
