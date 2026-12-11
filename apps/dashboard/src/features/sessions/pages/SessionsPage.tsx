import { Link } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { Html } from '@/components/common/Html';
import { Icon } from '@/components/common/Icon';
import { LiveBadge } from '@/components/common/LiveBadge';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Tip } from '@/components/common/Tip';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { enabledAgentIds, pickerAgents } from '@/lib/agents';
import { ApiError } from '@/services/api/client';
import { useIngestOnceMutation } from '@/services/mutations/ingest/useIngestOnceMutation';
import { useHookHealthQuery } from '@/services/queries/sessions/useHookHealthQuery';
import { useSessionsQuery } from '@/services/queries/sessions/useSessionsQuery';
import { useShellQuery } from '@/services/queries/shell/useShellQuery';
import { HookBanner } from '../components/HookBanner';
import { HookHealthTable } from '../components/HookHealthTable';
import { SessionsEmpty } from '../components/SessionsEmpty';
import { SessionsKpis } from '../components/SessionsKpis';
import { SessionsTable } from '../components/SessionsTable';
import { SessionsToolbar } from '../components/SessionsToolbar';
import { useLiveSessions } from '../hooks/useLiveSessions';
import { useSessionsNav } from '../hooks/useSessionsNav';
import { toSessionsQuery } from '../lib/sessions-search';
import { repoOptions, sessionsState } from '../lib/sessions-state';

/** Sessions: KPIs, the filtered and paged list, and hook health (apps/web `/sessions`). */
export function SessionsPage() {
  const { t } = useI18n();
  const { search, setFilter, setPage, clear } = useSessionsNav();
  const list = useSessionsQuery(toSessionsQuery(search));
  const health = useHookHealthQuery();
  const shell = useShellQuery();
  const refresh = useIngestOnceMutation();
  const live = useLiveSessions(list.data?.stamp);

  if (list.isPending || health.isPending) return <PageSkeleton cards={4} rows={6} />;
  // No database yet answers 503 `unavailable`: that is the empty state, not an error.
  const noDatabase = list.isError && list.error instanceof ApiError && list.error.code === 'unavailable';
  if (list.isError && !noDatabase) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;

  const rows = health.data?.rows ?? [];
  const page = list.data;
  const state = sessionsState(page ? page.any : null, rows);
  const bad = rows.filter((h) => h.status === 'bad');
  // The filter lists the tools that are switched on. Sessions of a tool switched off later stay in the list.
  const tools = pickerAgents(enabledAgentIds(shell.data?.enabledTargets ?? []), search.tool);

  return (
    <div data-page="sessions" className="mx-auto max-w-[1440px] space-y-4">
      <PageHeader
        size="md"
        title={
          <>
            <Html k="s.s.title" />
            <Tip k="sessions" />
          </>
        }
        sub={<Html k="s.hint.s.sub" as="p" />}
        actions={
          <>
            <LiveBadge state={live} />
            <span className="mono hidden text-xs text-muted-foreground lg:inline">acc sessions list</span>
            <Button variant="secondary" render={<Link to="/$" params={{ _splat: 'threads' }} />} nativeButton={false}>
              <Icon n="gitbranch" />
              {t('v.page_threads')}
            </Button>
            <Button variant="secondary" type="button" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
              <Icon n="refresh" className={refresh.isPending ? 'animate-spin' : ''} />
              <Html k="s.s.refresh" />
            </Button>
          </>
        }
      />

      {state === 'data' ? <HookBanner bad={bad} /> : null}
      {state !== 'data' ? <SessionsEmpty state={state} /> : null}

      {state === 'data' && page ? (
        <div className="space-y-4">
          <SessionsKpis kpis={page.kpis} />
          <Card size="flat" render={<section aria-labelledby="h-list" />} className={list.isPlaceholderData ? 'overflow-hidden opacity-70' : 'overflow-hidden'}>
            <SessionsTable
              rows={page.rows}
              total={page.total}
              page={page.page}
              pageSize={page.pageSize}
              onPage={setPage}
              onClear={clear}
              toolbar={
                <SessionsToolbar
                  search={search}
                  repos={repoOptions(rows, page.facets.repos)}
                  tools={tools}
                  features={page.facets.features}
                  setFilter={setFilter}
                  clear={clear}
                />
              }
            />
          </Card>
        </div>
      ) : null}

      {state !== 'nohooks' ? <HookHealthTable rows={rows} nowMs={Date.now()} /> : null}
    </div>
  );
}
