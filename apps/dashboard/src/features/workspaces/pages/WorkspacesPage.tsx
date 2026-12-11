import { Link } from '@tanstack/react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Segmented } from '@/components/common/Segmented';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { LEGACY_WEB_URL } from '@/configs/app-config';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useShellQuery } from '@/services/queries/shell/useShellQuery';
import { useWorkspacesQuery } from '@/services/queries/workspaces/useWorkspacesQuery';
import { DriftPanel } from '../components/DriftPanel';
import { ReposPanel } from '../components/ReposPanel';
import { useWorkspacesNav } from '../hooks/useWorkspacesNav';
import { openDrift, toRepos } from '../lib/workspaces-state';

/** Workspaces: every repo ACC manages, and the open drift events (apps/web `/workspaces`). */
export function WorkspacesPage() {
  const { t } = useI18n();
  const { search, setTab, setFilter, clear } = useWorkspacesNav();
  const query = useWorkspacesQuery();
  const shell = useShellQuery();
  if (query.isPending) return <PageSkeleton cards={0} rows={8} />;
  // No database yet answers 503 `unavailable`: that is the empty state, not an error.
  const noDatabase = query.isError && query.error instanceof ApiError && query.error.code === 'unavailable';
  if (query.isError && !noDatabase) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;

  const core = query.data;
  const repos = core ? toRepos(core) : [];
  const open = core ? openDrift(core) : [];
  const nowMs = query.dataUpdatedAt;
  const tab = search.tab ?? 'repos';
  // The adapters switched on in acc.config.yaml; before the shell answers, every adapter a workspace has written shows.
  const enabled = shell.data ? shell.data.enabledTargets : [...new Set(repos.flatMap((repo) => repo.adapters))];
  const rulesVersion = repos.find((repo) => repo.rulesVersion)?.rulesVersion ?? shell.data?.rulesVersion ?? null;
  return (
    <div data-page="workspaces" className="mx-auto max-w-[1440px] space-y-4">
      <PageHeader
        size="md"
        title={t('m.ws.h1')}
        sub={
          <>
            {t('m.ws.sub')}{' '}
            <span className="mono text-xs">
              sync_runs {'\u00b7'} generated_files {'\u00b7'} drift_events
            </span>
          </>
        }
        actions={
          <>
            {/* Registering a workspace writes to the registry; it runs in the legacy dashboard until the server has write routes. */}
            <Button render={<a href={`${LEGACY_WEB_URL}/workspaces#add`} title="acc workspace add <path>" />} nativeButton={false}>
              <Icon n="plus" />
              {t('d.ws.add')}
            </Button>
            <Segmented
              role="tablist"
              aria-label={t('m.ws.h1')}
              value={tab}
              onValueChange={(next) => setTab(next as 'repos' | 'drift')}
              options={[
                {
                  value: 'repos',
                  id: 'tab-repos',
                  label: (
                    <>
                      {t('m.ws.tab.repos')} <span className="text-muted-foreground tabular-nums">{repos.length}</span>
                    </>
                  ),
                },
                {
                  value: 'drift',
                  id: 'tab-drift',
                  label: (
                    <>
                      {t('m.ws.drift')}{' '}
                      <StatusBadge kind="drift" className="ml-1 py-0">
                        {open.length}
                      </StatusBadge>
                    </>
                  ),
                },
              ]}
            />
          </>
        }
      />
      {noDatabase ? (
        <EmptyState icon="db" title={t('d.ws.nodb_title')} text={t('d.ws.nodb_text')} cli="acc sync --all">
          <Button variant="secondary" render={<Link to="/" />} nativeButton={false}>
            {t('t.nav_overview')}
          </Button>
        </EmptyState>
      ) : tab === 'repos' ? (
        <ReposPanel repos={repos} nowMs={nowMs} enabled={enabled} search={search} setFilter={setFilter} clear={clear} />
      ) : (
        <DriftPanel open={open} rulesVersion={rulesVersion} repoCount={repos.length} />
      )}
    </div>
  );
}
