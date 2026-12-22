import { useState } from 'react';
import type { HomePullPreview, HomeView } from '@acc/server-client/browser';
import { AppLink as Link } from '@/components/common/AppLink';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { SectionMotion, Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { StatusBadge, type StatusKind } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { failureMessage } from '@/services/api/writes';
import { useHomePullPreviewMutation } from '@/services/mutations/homes/useHomeMutations';
import { useHomesQuery } from '@/services/queries/homes/useHomesQuery';
import { SettingsHeader } from '../components/SettingsHeader';
import { AddHomeDialog, PullHomeDialog, RemoveHomeDialog } from '../components/HomeDialogs';
import { matchedByLabel } from '@/lib/home-match';
import { canPull, holdsOf, pullBadge, type PullBadge, type PullCheck } from '../lib/homes';

const STATUS: Record<HomeView['status'], { kind: StatusKind; label: MessageKey }> = {
  ok: { kind: 'synced', label: 'v.hm_status_ok' },
  missing: { kind: 'error', label: 'v.hm_status_missing' },
  invalid: { kind: 'drift', label: 'v.hm_status_invalid' },
};

const BADGE_KIND: Record<PullBadge['tone'], StatusKind> = { ok: 'synced', wait: 'primary', blocked: 'drift', error: 'error' };

/** Settings > Homes (docs/design/home-repo.md 8): the home repos added on this machine, with Add, Pull and Remove behind a confirm dialog. */
export function HomesPage() {
  const { t, rich } = useI18n();
  const homes = useHomesQuery();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<HomeView | null>(null);
  const [pulling, setPulling] = useState<{ home: HomeView; check: HomePullPreview } | null>(null);
  const [checks, setChecks] = useState<Record<string, PullCheck>>({});
  const [checking, setChecking] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const preview = useHomePullPreviewMutation();

  if (homes.isPending) return <PageSkeleton cards={2} rows={3} />;
  if (homes.isError) {
    // No server write services (or no server) answers 503; the page cannot do anything then.
    return <ErrorState error={homes.error} onRetry={() => void homes.refetch()} />;
  }
  const rows = homes.data.homes;
  const cmd = (text: string) => <span className="mono">{text}</span>;

  const check = (home: HomeView) => {
    setChecking(home.id);
    preview.mutate(home.id, {
      onSuccess: (pull) => setChecks((all) => ({ ...all, [home.id]: { kind: 'result', pull } })),
      onError: (error) => setChecks((all) => ({ ...all, [home.id]: { kind: 'error', message: failureMessage(error, t('v.hm_err_generic')) } })),
      onSettled: () => setChecking(null),
    });
  };
  const done = (message: string) => {
    setNotice(message);
    // What a home delivered changed, so a waiting pull no longer applies.
    setChecks({});
  };

  return (
    <div data-page="homes" className="mx-auto max-w-[1440px] space-y-4">
      <SettingsHeader
        title={t('v.hm_title')}
        sub={t('v.hm_sub')}
        actions={
          <>
            <span className="mono hidden text-xs text-muted-foreground lg:inline">acc home add</span>
            <Button type="button" onClick={() => setAdding(true)}>
              <Icon n="plus" />
              {t('v.hm_add')}
            </Button>
          </>
        }
      />

      <SectionMotion index={1} className="flex items-center gap-3 rounded-lg border bg-muted/50 px-4 py-3 text-[13px]">
        <Icon n="info" className="text-primary" />
        <p className="flex-1">{t('v.hm_info')}</p>
      </SectionMotion>

      {notice ? (
        <p role="status" className="rounded-lg border border-synced/40 bg-synced/10 px-4 py-2 text-[13px]">
          {notice}
        </p>
      ) : null}

      {rows.length === 0 ? (
        <SectionMotion index={2}>
          <Card size="flat" className="px-4 py-12 text-center">
            <Icon n="folder" className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium">{t('v.hm_empty_t')}</p>
            <p className="text-xs text-muted-foreground">{rich('v.hm_empty_s', { cmd: cmd('acc home add') })}</p>
          </Card>
        </SectionMotion>
      ) : (
        <Stagger className="grid gap-4 lg:grid-cols-2">
          {rows.map((home) => {
            const badge = pullBadge(checks[home.id]);
            const result = checks[home.id];
            const holds = holdsOf(home.counts);
            const state = STATUS[home.status];
            return (
              <StaggerItem key={home.id}>
                <Card size="flat" render={<article />} aria-labelledby={`home-${home.id}`}>
                  <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
                    <Icon n="folder" className="size-5" />
                    <h2 id={`home-${home.id}`} className="mono text-[15px] font-semibold">
                      {home.id}
                    </h2>
                    {home.title ? <span className="text-[13px] text-muted-foreground">{home.title}</span> : null}
                    <StatusBadge kind={state.kind} className="ml-auto">
                      <Icon n={home.status === 'ok' ? 'check' : 'alert'} />
                      {t(state.label)}
                    </StatusBadge>
                  </div>
                  <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 px-4 py-3 text-[13px]">
                    <dt className="text-muted-foreground">{t('v.hm_folder')}</dt>
                    <dd className="mono min-w-0 break-all">
                      <R>{home.dir}</R>
                    </dd>
                    <dt className="text-muted-foreground">{t('v.hm_remote')}</dt>
                    <dd className="min-w-0 break-all">
                      {home.url ? (
                        <span className="mono">
                          <R>{home.url}</R>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">{t('v.hm_local')}</span>
                      )}
                    </dd>
                    {home.url ? (
                      <>
                        <dt className="text-muted-foreground">{t('v.hm_ref')}</dt>
                        <dd className="mono">{home.ref ?? '\u2014'}</dd>
                        <dt className="text-muted-foreground">{t('v.hm_sha')}</dt>
                        <dd className="mono">{home.sha ? home.sha.slice(0, 7) : '\u2014'}</dd>
                      </>
                    ) : null}
                    <dt className="text-muted-foreground">{t('v.hm_holds')}</dt>
                    <dd>{holds.length === 0 ? t('v.hm_holds_none') : holds.map((item) => `${item.count} ${t(item.label)}`).join(', ')}</dd>
                    {home.message ? (
                      <>
                        <dt className="text-muted-foreground">{t('v.hm_problem')}</dt>
                        <dd className="text-error">{home.message}</dd>
                      </>
                    ) : null}
                    <dt className="text-muted-foreground">{t('v.hm_workspaces')}</dt>
                    <dd>
                      {home.workspaces.length === 0 ? (
                        <span className="text-muted-foreground">{t('v.hm_ws_none')}</span>
                      ) : (
                        <ul className="space-y-1">
                          {home.workspaces.map((workspace) => {
                            const by = matchedByLabel(workspace.matchedBy);
                            return (
                              <li key={workspace.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <Link href={`/workspaces/${encodeURIComponent(workspace.id)}`} className="mono hover:underline">
                                  <R kind="repo">{workspace.id}</R>
                                </Link>
                                <span className="text-xs text-muted-foreground">
                                  {workspace.manifest} · {by ? t(by) : workspace.matchedBy}
                                </span>
                                {workspace.differences > 0 ? (
                                  <StatusBadge kind="drift">
                                    <Icon n="alert" />
                                    {workspace.differences === 1 ? t('v.hm_ws_diff_one') : t('v.hm_ws_diff_n', { n: workspace.differences })}
                                  </StatusBadge>
                                ) : (
                                  <Tag>{t('v.hm_ws_in_sync')}</Tag>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </dd>
                  </dl>
                  <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2.5">
                    {badge ? (
                      <StatusBadge kind={BADGE_KIND[badge.tone]}>
                        <Icon n={badge.tone === 'ok' ? 'check' : badge.tone === 'wait' ? 'download' : 'alert'} />
                        {t(badge.label, { n: badge.n ?? 0 })}
                      </StatusBadge>
                    ) : null}
                    {result?.kind === 'error' ? <span className="text-xs text-error">{result.message}</span> : null}
                    <span className="ml-auto flex items-center gap-2">
                      {canPull(home) ? (
                        result?.kind === 'result' && result.pull.state !== 'current' ? (
                          <Button type="button" size="sm" onClick={() => setPulling({ home, check: result.pull })}>
                            <Icon n="download" />
                            {result.pull.state === 'ready' ? t('v.hm_pull') : t('v.hm_pull_details')}
                          </Button>
                        ) : (
                          <Button type="button" size="sm" variant="secondary" disabled={checking === home.id} onClick={() => check(home)}>
                            <Icon n="refresh" className={checking === home.id ? 'animate-spin' : ''} />
                            {checking === home.id ? t('v.hm_checking') : t('v.hm_check')}
                          </Button>
                        )
                      ) : null}
                      <Button type="button" size="sm" variant="secondary" onClick={() => setRemoving(home)}>
                        <Icon n="trash" />
                        {t('v.hm_remove')}
                      </Button>
                    </span>
                  </div>
                </Card>
              </StaggerItem>
            );
          })}
        </Stagger>
      )}

      <AddHomeDialog open={adding} onOpenChange={setAdding} onDone={done} />
      <PullHomeDialog home={pulling?.home ?? null} check={pulling?.check ?? null} onClose={() => setPulling(null)} onDone={done} />
      <RemoveHomeDialog home={removing} onClose={() => setRemoving(null)} onDone={done} />
    </div>
  );
}
