import { Link, getRouteApi } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { StatLinkCard } from '@/components/common/StatLinkCard';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useRepoMemoryQuery } from '@/services/queries/memory/useRepoMemoryQuery';
import { MemoryExport } from '../components/MemoryExport';
import { MemoryFlags, MemoryStatusChip, MemoryTypeChip } from '../components/MemoryChips';
import { RecallsTable } from '../components/RecallsTable';

const route = getRouteApi('/memory/repos/$id');

/** Memory of one repo: what an agent working there sees (its memories and the global ones), its summary and its recalls. */
export function RepoMemoryPage() {
  const { t } = useI18n();
  const { id } = route.useParams();
  const query = useRepoMemoryQuery(id);
  if (query.isPending) return <PageSkeleton cards={3} rows={5} />;
  const noDatabase = query.isError && query.error instanceof ApiError && query.error.code === 'unavailable';
  if (query.isError && !noDatabase) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const data = query.data;
  if (!data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const repoName = <R kind="repo">{data.workspace}</R>;
  return (
    <div data-page="memory-repo" className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        size="md"
        title={<span className="mono">{repoName}</span>}
        sub={t('d.mem.repo.sub')}
        actions={
          <>
            <MemoryExport repo={data.workspace} />
            <Button variant="secondary" render={<Link to="/memory" search={{ repo: data.workspace }} />} nativeButton={false}>
              <Icon n="db" />
              {t('d.mem.repo.all')}
            </Button>
          </>
        }
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatLinkCard
          label={t('d.mem.status.active')}
          value={data.counts.active}
          sub={t('d.mem.repo.active_h')}
          link={<Link to="/memory" search={{ repo: data.workspace }} />}
        />
        <StatLinkCard
          label={t('d.mem.status.pending')}
          value={data.counts.pending}
          sub={t('d.mem.repo.pending_h')}
          link={<Link to="/memory" search={{ repo: data.workspace, tab: 'review' }} />}
          tone={data.counts.pending > 0 ? 'text-drift' : undefined}
        />
        <StatLinkCard
          label={t('d.mem.tab.review')}
          value={data.counts.review}
          sub={t('d.mem.repo.review_h')}
          link={<Link to="/memory" search={{ repo: data.workspace, tab: 'review' }} />}
        />
      </div>

      <Card size="flat" render={<section aria-labelledby="mem-repo-set" />} className="space-y-3 px-4 py-4 text-[13px]">
        <h2 id="mem-repo-set" className="text-[15px] font-semibold">
          {t('d.mem.repo.settings')}
        </h2>
        <div className="flex flex-wrap gap-2">
          <StatusBadge kind={data.settings.enabled ? 'synced' : 'disabled'}>
            {data.settings.enabled ? t('d.mem.set.extract_on') : t('d.mem.set.extract_off')}
          </StatusBadge>
          <StatusBadge kind={data.settings.inject ? 'synced' : 'disabled'}>
            {data.settings.inject ? t('d.mem.set.inject_on') : t('d.mem.set.inject_off')}
          </StatusBadge>
          <StatusBadge kind="primary">{t('d.mem.set.provider', { name: data.settings.llmProvider ?? t('d.mem.set.provider_auto') })}</StatusBadge>
        </div>
        {data.profile ? (
          <div>
            <p className="lbl">{data.profileManual ? t('d.mem.repo.profile_manual') : t('d.mem.repo.profile')}</p>
            <p className="mt-1 whitespace-pre-line text-muted-foreground">{data.profile}</p>
          </div>
        ) : null}
      </Card>

      <Card size="flat" render={<section aria-labelledby="mem-repo-rows" />} className="overflow-hidden">
        <h2 id="mem-repo-rows" className="border-b px-4 py-3 text-[15px] font-semibold">
          {t('d.mem.repo.visible', { a: data.rows.length, b: data.total })}
        </h2>
        {data.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">{t('d.mem.repo.none')}</p>
        ) : (
          <ul className="divide-y">
            {data.rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-start gap-2 px-4 py-2.5 text-[13px]">
                <MemoryTypeChip type={row.type} />
                <span className="min-w-0 flex-1">
                  <Link className="hover:underline" to="/memory/$id" params={{ id: row.id }}>
                    {row.text}
                  </Link>
                  <MemoryFlags row={row} />
                </span>
                <MemoryStatusChip status={row.status} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card size="flat" render={<section aria-labelledby="mem-repo-recalls" />} className="overflow-hidden">
        <h2 id="mem-repo-recalls" className="border-b px-4 py-3 text-[15px] font-semibold">
          {t('d.mem.recalls.log')}
        </h2>
        <RecallsTable rows={data.recalls} nowMs={data.nowMs} showRepo={false} />
      </Card>
    </div>
  );
}
