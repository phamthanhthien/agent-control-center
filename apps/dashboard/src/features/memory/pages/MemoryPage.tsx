import { Link } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { CodeCopy } from '@/components/common/CodeCopy';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useMemoryListQuery } from '@/services/queries/memory/useMemoryListQuery';
import { MemoryExport } from '../components/MemoryExport';
import { MemoryTable } from '../components/MemoryTable';
import { MemoryTabs } from '../components/MemoryTabs';
import { MemoryToolbar } from '../components/MemoryToolbar';
import { RecallsPanel } from '../components/RecallsPanel';
import { ReviewPanels } from '../components/ReviewPanels';
import { useMemoryNav } from '../hooks/useMemoryNav';
import { activeMemoryFilters, toMemoryQuery } from '../lib/memory-search';

/** Memory: what ACC remembers about your repos, in four tabs (apps/web `/memory`). */
export function MemoryPage() {
  const { t } = useI18n();
  const { search, setFilter, setTab, setPage, clear } = useMemoryNav();
  const list = useMemoryListQuery(toMemoryQuery(search));
  if (list.isPending) return <PageSkeleton cards={0} rows={8} />;
  // No database yet answers 503 `unavailable`: that is the empty state, not an error.
  const noDatabase = list.isError && list.error instanceof ApiError && list.error.code === 'unavailable';
  if (list.isError && !noDatabase) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  const data = list.data;
  const header = (
    <PageHeader
      size="md"
      title={t('d.mem.title')}
      sub={t('d.mem.sub')}
      actions={
        <>
          <MemoryExport repo={search.repo} />
          <Button variant="secondary" render={<Link to="/memory/settings" />} nativeButton={false}>
            <Icon n="settings" />
            {t('d.mem.settings')}
          </Button>
        </>
      }
    />
  );
  if (!data || (data.counts.all === 0 && activeMemoryFilters(search) === 0)) {
    return (
      <div data-page="memory" className="mx-auto max-w-[1440px] space-y-4">
        {header}
        <Card size="flat" render={<section aria-labelledby="mem-empty" />} className="px-6 py-10 text-center">
          <span className="mx-auto grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
            <Icon n="db" />
          </span>
          <h2 id="mem-empty" className="mt-3 text-[15px] font-semibold">
            {t('d.mem.empty')}
          </h2>
          <p className="mx-auto mt-1 max-w-lg text-[13px] text-muted-foreground">{t('d.mem.empty_h')}</p>
          <CodeCopy cmd="acc memory list" className="mx-auto mt-4 max-w-sm py-2 text-left" />
        </Card>
      </div>
    );
  }
  const toolbar = <MemoryToolbar search={search} repos={data.allRepos} setFilter={setFilter} clear={clear} />;
  return (
    <div data-page="memory" className="mx-auto max-w-[1440px] space-y-4">
      {header}
      <MemoryTabs active={data.tab === 'graph' ? 'all' : data.tab} counts={data.counts} onTab={setTab} />
      {data.tab === 'recalls' ? <RecallsPanel data={data} /> : null}
      {data.tab === 'review' ? <ReviewPanels data={data} /> : null}
      {data.tab !== 'recalls' ? (
        <Card
          size="flat"
          render={<section aria-label={t('d.mem.title')} />}
          className={list.isPlaceholderData ? 'overflow-hidden opacity-70' : 'overflow-hidden'}
        >
          <MemoryTable data={data} onPage={setPage} onClear={clear} toolbar={toolbar} />
        </Card>
      ) : null}
    </div>
  );
}
