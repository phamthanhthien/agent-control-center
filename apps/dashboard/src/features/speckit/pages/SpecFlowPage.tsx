import { getRouteApi } from '@tanstack/react-router';
import { AppLink as Link } from '@/components/common/AppLink';
import { SectionMotion } from '@/components/common/SectionMotion';
import { DetailFallback } from '@/components/common/PageFallback';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useSpecFlowQuery } from '@/services/queries/speckit/useSpecFlowQuery';
import { SpecChat } from '../components/SpecChat';
import { SpecFlowView } from '../components/SpecFlowView';

const route = getRouteApi('/library/speckit/specs/$workspace/$feature');

/** Library > Spec Kit > one spec (apps/web app/library/speckit/specs/[workspace]/[feature]/page.tsx): the flow left, the chat right. */
export function SpecFlowPage() {
  const { t } = useI18n();
  const { workspace, feature } = route.useParams();
  const { session } = route.useSearch();
  const query = useSpecFlowQuery(workspace, feature);
  if (query.isPending) return <DetailFallback />;
  if (query.isError) {
    if (query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 400)) {
      return (
        <SectionMotion>
          <Card size="flat" render={<section role="status" />} className="mx-auto max-w-xl px-6 py-10 text-center">
            <h1 className="text-[15px] font-semibold">{t('d.sf.nf_title')}</h1>
            <p className="mono mt-1 text-xs text-muted-foreground">
              {workspace} · specs/{feature}
            </p>
            <Button variant="secondary" className="mt-4" render={<Link href="/library/speckit/preset" />} nativeButton={false}>
              {t('d.sf.nf_back')}
            </Button>
          </Card>
        </SectionMotion>
      );
    }
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  const data = query.data;
  const basePath = `/library/speckit/specs/${encodeURIComponent(workspace)}/${encodeURIComponent(feature)}`;
  return (
    <SpecFlowView
      data={data}
      chat={
        <SpecChat workspaceId={workspace} context={data.context} defaultAgent={data.flow.flowAssignment.agent} selected={session ?? null} basePath={basePath} />
      }
    />
  );
}
