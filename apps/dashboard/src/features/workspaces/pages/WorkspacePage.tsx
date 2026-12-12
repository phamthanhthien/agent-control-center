import { Link, getRouteApi } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { CopyLabelButton } from '@/components/common/CopyLabelButton';
import { RepoStatusChip } from '@/components/common/RepoStatusChip';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Tag } from '@/components/ui/tag';
import { LEGACY_WEB_URL } from '@/configs/app-config';
import { HandoffCardView } from '@/features/handoffs/components/HandoffCardView';
import { useI18n } from '@/hooks/useI18n';
import { DOT } from '@/lib/glyphs';
import { ApiError } from '@/services/api/client';
import { useRepoHandoffQuery } from '@/services/queries/handoffs/useRepoHandoffQuery';
import { useWorkspaceQuery } from '@/services/queries/workspaces/useWorkspaceQuery';
import { useWorkspacesQuery } from '@/services/queries/workspaces/useWorkspacesQuery';
import { BudgetTab } from '../components/BudgetTab';
import { RepoDriftTab } from '../components/RepoDriftTab';
import { RunsTab } from '../components/RunsTab';
import { SpeckitTab } from '../components/SpeckitTab';
import { REPO_TABS, type RepoTab } from '../lib/workspaces-search';
import { deliveryLabel, modeLabel, openDrift, toRepos } from '../lib/workspaces-state';

const route = getRouteApi('/workspaces/$id');

const TAB_LABEL = { runs: 'd.ws.tab_runs', drift: 'v.ws_tab_drift', budget: 'v.ws_tab_budget', speckit: 'v.ws_tab_speckit' } as const;

/** One workspace: its status, handoff card, and tabs for sync runs, drift, context budget and Spec Kit (apps/web `/workspaces/[id]`). */
export function WorkspacePage() {
  const { t } = useI18n();
  const { id } = route.useParams();
  const { tab = 'runs' } = route.useSearch();
  const navigate = route.useNavigate();
  const query = useWorkspaceQuery(id);
  const all = useWorkspacesQuery();
  const handoff = useRepoHandoffQuery(id);
  if (query.isPending) return <PageSkeleton cards={0} rows={5} />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404)
      return (
        <EmptyPanel icon="folder" title={t('d.ws.missing_title')} text={t('d.ws.missing_text', { r: id })} cli="acc workspace list">
          <Button variant="secondary" render={<Link to="/workspaces" />} nativeButton={false}>
            {t('m.ws.h1')}
          </Button>
        </EmptyPanel>
      );
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  const core = query.data;
  const repo = toRepos(core)[0];
  if (!repo) return <ErrorState error={new Error(t('d.ws.missing_title'))} />;
  const open = openDrift(core, id);
  const nowMs = query.dataUpdatedAt;
  const counts: Partial<Record<RepoTab, number>> = { drift: open.length };
  return (
    <div data-page="repo" className="mx-auto max-w-6xl pb-10">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <Label className="sr-only" htmlFor="repo-switcher">
              {t('v.ws_switcher')}
            </Label>
            <FormSelect
              id="repo-switcher"
              value={id}
              onValueChange={(next) => void navigate({ to: '/workspaces/$id', params: { id: next }, search: { tab } })}
              options={(all.data?.ids ?? [id]).map((value) => ({ value, label: value }))}
            />
            <RepoStatusChip status={repo.status} drift={repo.drift} />
            {repo.projectOnly ? <Tag>{t('d.ws.project_only')}</Tag> : null}
          </div>
          <p className="mt-1 flex flex-wrap gap-x-4 text-[13px] text-muted-foreground">
            <span className="mono">
              <R>{repo.path}</R>
            </span>
            <span>
              {deliveryLabel(repo.delivery)} {DOT} {modeLabel(repo.contentMode)}
            </span>
            <span>
              {repo.lastSyncAt ? (
                <>
                  {t('v.ws_synced')} <Ago iso={repo.lastSyncAt} nowMs={nowMs} />
                </>
              ) : (
                t('v.ws_never')
              )}
              {repo.rulesVersion ? (
                <span className="mono">
                  {' '}
                  {DOT} rules@{repo.rulesVersion}
                </span>
              ) : null}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <CopyLabelButton text={`acc sync ${id}`} label={t('d.ws.copy_sync', { r: id })} variant="secondary" size="default">
            <Icon n="refresh" />
            {t('v.ws_sync')}
          </CopyLabelButton>
        </div>
      </div>

      {handoff.data ? (
        <div className="mt-4">
          <HandoffCardView card={handoff.data} />
        </div>
      ) : null}

      <div className="mt-5 flex gap-6 border-b" role="tablist" aria-label={id}>
        {REPO_TABS.map((item) => (
          <Link
            key={item}
            role="tab"
            className="tab"
            to="/workspaces/$id"
            params={{ id }}
            search={{ tab: item }}
            resetScroll={false}
            aria-selected={item === tab}
          >
            {t(TAB_LABEL[item])}
            {counts[item] ? <Tag>{counts[item]}</Tag> : null}
          </Link>
        ))}
        <Link className="tab ml-auto" to="/sessions" search={{ repo: id }}>
          {t('v.ws_tab_sessions')}
          <Icon n="ext" />
        </Link>
      </div>
      <section className="pt-5" role="tabpanel">
        {tab === 'runs' ? <RunsTab runs={core.runs} nowMs={nowMs} /> : null}
        {tab === 'drift' ? <RepoDriftTab id={id} open={open} /> : null}
        {tab === 'budget' ? <BudgetTab id={id} /> : null}
        {tab === 'speckit' ? <SpeckitTab id={id} /> : null}
      </section>
      <p className="mt-6 text-xs text-muted-foreground">
        {t('d.ws.rules_legacy')}{' '}
        <a className="text-primary hover:underline" href={`${LEGACY_WEB_URL}/workspaces/${encodeURIComponent(id)}`}>
          {t('d.soon.open')}
        </a>
      </p>
    </div>
  );
}
