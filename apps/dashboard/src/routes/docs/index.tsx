import { createFileRoute } from '@tanstack/react-router';
import { DetailFallback } from '@/components/common/PageFallback';
import { DocPage } from '@/features/docs/pages/DocPage';

export const Route = createFileRoute('/docs/')({
  pendingComponent: () => <DetailFallback />,
  component: () => <DocPage slug="index" />,
});
