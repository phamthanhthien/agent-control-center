import { getRouteApi } from '@tanstack/react-router';
import { DetailFallback } from '@/components/common/PageFallback';
import { ErrorState } from '@/components/common/ErrorState';
import { ApiError } from '@/services/api/client';
import { useRuleQuery } from '@/services/queries/library/useRuleQuery';
import { NotFoundCard } from '../components/NotFoundCard';
import { RuleView } from '../components/RuleView';
import { toRuleDetail } from '../lib/detail';

const route = getRouteApi('/library/rules/$id');

/** Library > Rules > one rule (apps/web app/library/rules/[id]/page.tsx). */
export function RulePage() {
  const { id } = route.useParams();
  const query = useRuleQuery(id);
  if (query.isPending) return <DetailFallback />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundCard what="Rule not found" id={id} back="/library/rules" />;
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  return <RuleView detail={toRuleDetail(query.data)} />;
}
