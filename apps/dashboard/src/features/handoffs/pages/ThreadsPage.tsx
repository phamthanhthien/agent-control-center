import { Link } from '@tanstack/react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useThreadsQuery } from '@/services/queries/handoffs/useThreadsQuery';
import { ThreadsTable } from '../components/ThreadsTable';
import { splitThreads } from '../lib/handoff';

/** Threads: one row per repo and branch, the open ones first (apps/web `/threads`). */
export function ThreadsPage() {
  const { t } = useI18n();
  const query = useThreadsQuery();
  if (query.isPending) return <PageSkeleton cards={0} rows={6} />;
  const noDatabase = query.isError && query.error instanceof ApiError && query.error.code === 'unavailable';
  if (query.isError && !noDatabase) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const threads = query.data?.threads ?? [];
  const nowMs = query.data?.nowMs ?? query.dataUpdatedAt;
  const { open, ended } = splitThreads(threads);
  return (
    <div data-page="threads" className="mx-auto max-w-[1440px] space-y-4">
      <PageHeader
        size="md"
        title={t('d.th.title')}
        sub={t('d.th.hint')}
        actions={
          <>
            <Button variant="secondary" render={<Link to="/settings/handoff" />} nativeButton={false}>
              <Icon n="settings" />
              {t('d.th.settings')}
            </Button>
            <Button variant="secondary" render={<Link to="/sessions" />} nativeButton={false}>
              <Icon n="messages" />
              {t('t.nav_sessions')}
            </Button>
          </>
        }
      />
      {threads.length === 0 ? (
        <EmptyState icon="gitbranch" title={t('d.th.title')} text={noDatabase ? t('d.ws.nodb_text') : t('d.th.empty')} cli="acc handoff status" />
      ) : null}
      {threads.length > 0 ? (
        <Card size="flat" render={<section aria-labelledby="h-open" />} className="overflow-hidden">
          <div className="border-b px-4 py-3">
            <h2 id="h-open" className="text-[15px] font-semibold">
              {t('d.th.open')} <span className="mono text-xs font-normal text-muted-foreground">{open.length}</span>
            </h2>
            <p className="text-xs text-muted-foreground">{t('d.h.hint')}</p>
          </div>
          {open.length > 0 ? <ThreadsTable rows={open} nowMs={nowMs} /> : <p className="px-4 py-3 text-[13px] text-muted-foreground">{t('d.th.noOpen')}</p>}
        </Card>
      ) : null}
      {ended.length > 0 ? (
        <Card size="flat" render={<section aria-labelledby="h-ended" />} className="overflow-hidden">
          <div className="border-b px-4 py-3">
            <h2 id="h-ended" className="text-[15px] font-semibold">
              {t('d.th.ended')} <span className="mono text-xs font-normal text-muted-foreground">{ended.length}</span>
            </h2>
          </div>
          <ThreadsTable rows={ended} nowMs={nowMs} />
        </Card>
      ) : null}
    </div>
  );
}
