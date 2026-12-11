import { Link, getRouteApi } from '@tanstack/react-router';
import { AppLink } from '@/components/common/AppLink';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useSessionRecallsQuery } from '@/services/queries/memory/useSessionRecallsQuery';
import { RecallsTable } from '../components/RecallsTable';

const route = getRouteApi('/memory/sessions/$id');

/** The memories one session was handed ("Memory loaded" of the session page). */
export function SessionRecallsPage() {
  const { t } = useI18n();
  const { id } = route.useParams();
  const query = useSessionRecallsQuery(id);
  if (query.isPending) return <PageSkeleton cards={0} rows={4} />;
  const noDatabase = query.isError && query.error instanceof ApiError && query.error.code === 'unavailable';
  if (query.isError && !noDatabase) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const rows = query.data?.rows ?? [];
  return (
    <div data-page="memory-session" className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        size="md"
        title={t('d.mem.sess.title')}
        sub={<span className="mono text-xs">{id}</span>}
        actions={
          <>
            <Button variant="secondary" render={<AppLink href={`/sessions/${encodeURIComponent(id)}`} />} nativeButton={false}>
              <Icon n="messages" />
              {t('d.mem.sess.open')}
            </Button>
            <Button variant="secondary" render={<Link to="/memory" search={{ tab: 'recalls' }} />} nativeButton={false}>
              {t('d.mem.tab.recalls')}
            </Button>
          </>
        }
      />
      <Card size="flat" render={<section aria-label={t('d.mem.sess.title')} />} className="overflow-hidden">
        <RecallsTable rows={rows} nowMs={query.data?.nowMs ?? 0} />
      </Card>
    </div>
  );
}
