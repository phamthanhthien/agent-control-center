import { getRouteApi } from '@tanstack/react-router';
import { DetailFallback } from '@/components/common/PageFallback';
import { ErrorState } from '@/components/common/ErrorState';
import { ApiError } from '@/services/api/client';
import { useSkillQuery } from '@/services/queries/library/useSkillQuery';
import { NotFoundCard } from '../components/NotFoundCard';
import { SkillView } from '../components/SkillView';
import { toSkillDetail } from '../lib/detail';

const route = getRouteApi('/library/skills/$id');

/** Library > Skills > one skill (apps/web app/library/skills/[id]/page.tsx). */
export function SkillPage() {
  const { id } = route.useParams();
  const query = useSkillQuery(id);
  if (query.isPending) return <DetailFallback />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundCard what="Skill not found" id={id} back="/library/skills" />;
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  return <SkillView detail={toSkillDetail(query.data)} />;
}
