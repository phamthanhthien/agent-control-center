import { createFileRoute } from '@tanstack/react-router';
import { DetailFallback } from '@/components/common/PageFallback';
import { DocPage } from '@/features/docs/pages/DocPage';

export const Route = createFileRoute('/docs/$slug')({
  pendingComponent: () => <DetailFallback />,
  component: function DocSlugRoute() {
    const { slug } = Route.useParams();
    return <DocPage slug={slug} />;
  },
});
