import { AppLink as Link } from '@/components/common/AppLink';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Confirm } from '@/components/common/Confirm';
import { Icon, type IconName } from '@/components/common/Icon';
import { useV } from '@/hooks/useT';
import { R } from '@/components/common/Redact';
import { TipButton } from '@/components/common/Tip';
import { KpiNumber } from '@/components/common/KpiNumber';
import type { OverviewBudget, OverviewFeedItem, OverviewReport } from '@acc/server-client/browser';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Ago, StatusChip, useAgoText } from '@/components/common/RepoCommon';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion, Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { toolInfo } from '@/components/common/SessionsCommon';

/**
 * The Overview as GET /api/v1/overview answers it: the server reduces the monitor, sessions, hook health and switch
 * tables apps/web reads in its own process to the counts, rows and feed items this page shows.
 */
export type OverviewData = OverviewReport;
type BudgetTotal = OverviewBudget;
type OverviewRepo = OverviewData['repos'][number];

interface Attention {
  key: string;
  chip: string;
  tone: 'drift' | 'error';
  body: React.ReactNode;
  action: { label: string; href: string };
}

export function OverviewView({ data }: { data: OverviewData }) {
  const v = useV();
  const ago = useAgoText();
  const { repos, nowMs } = data;
  const monitor = { local: data.machineId ? { machineId: data.machineId } : null, rulesVersion: data.rulesVersion };
  const openDrift = { length: data.drift.files };
  const driftRepos = data.drift.repos;
  const inSync = repos.filter((r) => r.status === 'synced').length;
  const handEdited = repos.filter((r) => r.status === 'drift').length;
  const lastSync =
    repos
      .map((r) => r.lastSyncAt)
      .filter((x): x is string => x !== null)
      .sort()
      .at(-1) ?? null;

  const attention: Attention[] = [];
  if (openDrift.length > 0) {
    const first = driftRepos.length === 1 ? `/workspaces/${encodeURIComponent(driftRepos[0] as string)}?tab=drift` : '/workspaces#drift';
    attention.push({
      key: 'drift',
      chip: v('ov_drift_chip'),
      tone: 'drift',
      body: v('ov_drift_text', { files: openDrift.length === 1 ? v('ov_drift_files_one') : v('ov_drift_files_n', { n: openDrift.length }), repos: '{repos}' })
        .split('{repos}')
        .flatMap((part, i) => (i === 0 ? [part] : [<RepoList key="repos" ids={driftRepos} />, part])),
      action: { label: v('ov_review'), href: first },
    });
  }
  for (const { tool, repos: rows } of data.silentHooks) {
    const name = toolInfo(tool)[0];
    attention.push({
      key: `hooks:${tool}`,
      chip: v('ov_hooks_chip'),
      tone: 'error',
      body:
        rows.length === 1
          ? v('ov_hooks_text_one', { tool: name, repo: '{repo}' })
              .split('{repo}')
              .flatMap((part, i) => (i === 0 ? [part] : [<RepoList key="repo" ids={[rows[0] ?? '']} />, part]))
          : v('ov_hooks_text', { tool: name, n: rows.length }),
      action: { label: v('ov_check'), href: '/settings/health' },
    });
  }

  const week = { length: data.week.sessions };
  const gotRules = data.week.withRules;
  const lockedEdits = data.week.locked;
  const switches = { rules: { length: data.rules.total } };
  const sharedRules = data.rules.shared;
  const repoRules = switches.rules.length - sharedRules;

  const repoColumns = useMemo<DataTableColumnDef<OverviewRepo>[]>(
    () => [
      {
        id: 'ws',
        accessorFn: (r) => r.id,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} sortLabel={v('ov_ws_col_ws')}>
            {v('ov_ws_col_ws')}
          </DataTableColumnHeader>
        ),
        cell: ({ row }) => (
          <Link href={`/workspaces/${encodeURIComponent(row.original.id)}`} className="hover:underline">
            <R kind="repo">{row.original.id}</R>
          </Link>
        ),
        meta: { cellClassName: 'mono' },
      },
      {
        id: 'status',
        enableSorting: false,
        header: () => v('ov_ws_col_status'),
        cell: ({ row }) =>
          row.original.status === 'drift' ? (
            <StatusBadge kind="drift">{v('ov_drift_chip')}</StatusBadge>
          ) : (
            <StatusChip status={row.original.status} drift={row.original.drift} />
          ),
      },
      {
        id: 'rules',
        accessorFn: (r) => r.rulesOn,
        sortDescFirst: true,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} sortLabel={v('ov_ws_col_rules')}>
            {v('ov_ws_col_rules')}
          </DataTableColumnHeader>
        ),
        cell: ({ row }) => row.original.rulesOn,
        meta: { align: 'right', cellClassName: 'tabular-nums' },
      },
      {
        id: 'ctx',
        accessorFn: (r) => r.budget?.total ?? -1,
        sortDescFirst: true,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} sortLabel={v('ov_ws_col_ctx')}>
            {v('ov_ws_col_ctx')}
          </DataTableColumnHeader>
        ),
        cell: ({ row }) => <ContextTotal total={row.original.budget ?? undefined} />,
        meta: { align: 'right', cellClassName: 'tabular-nums' },
      },
      {
        id: 'last',
        accessorFn: (r) => r.lastSyncAt ?? '',
        sortDescFirst: true,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} sortLabel={v('ov_ws_col_last')}>
            {v('ov_ws_col_last')}
          </DataTableColumnHeader>
        ),
        cell: ({ row }) => <Ago iso={row.original.lastSyncAt} nowMs={nowMs} />,
        meta: { align: 'right', cellClassName: 'text-muted-foreground' },
      },
    ],
    [v, nowMs]
  );

  const feed = useMemo(() => {
    const items: { key: string; at: string; icon: IconName; tone: string; text: React.ReactNode; sub: React.ReactNode }[] = [];
    for (const item of data.feed) items.push(feedItem(item));
    return items;

    function feedItem(item: OverviewFeedItem): (typeof items)[number] {
      if (item.kind === 'run') {
        const run = item;
        const ok = run.ok;
        return {
          key: `run:${run.id}`,
          at: run.at,
          icon: ok ? 'check' : 'x',
          tone: ok ? 'text-synced' : 'text-error',
          text: withRepo(ok ? v('ov_act_sync_ok', { ws: '{ws}', n: run.files }) : v('ov_act_sync_fail', { ws: '{ws}' }), run.workspaceId),
          sub: (
            <>
              <Ago iso={run.at} nowMs={nowMs} /> · rules@{run.rulesVersion}
            </>
          ),
        };
      }
      if (item.kind === 'session') {
        const s = item;
        const got = s.gotRules;
        return {
          key: `session:${s.id}`,
          at: s.at,
          icon: 'messages',
          tone: got ? 'text-running' : 'text-muted-foreground',
          text: (
            <>
              {withRepo(v('ov_act_session', { tool: toolInfo(s.tool)[0], ws: '{ws}' }), s.repo)},{' '}
              {got ? v('ov_act_session_rules') : v('ov_act_session_norules')}
            </>
          ),
          sub: (
            <>
              <Ago iso={s.at} nowMs={nowMs} /> · {v('ov_act_calls', { n: s.calls })}
            </>
          ),
        };
      }
      const change = item;
      const where = change.workspaceId ? v('sw_hist_in', { ws: '{ws}' }) : v('sw_hist_global');
      const key = change.to === 'on' ? 'sw_hist_on' : change.to === 'off' ? 'sw_hist_off' : 'sw_hist_inherit';
      return {
        key: `switch:${change.at}:${change.id}:${change.workspaceId ?? ''}`,
        at: change.at,
        icon: 'settings',
        tone: 'text-muted-foreground',
        text: change.workspaceId ? withRepo(v(key, { id: change.id, where }), change.workspaceId) : v(key, { id: change.id, where }),
        sub: <Ago iso={change.at} nowMs={nowMs} />,
      };
    }
  }, [data.feed, nowMs, v]);

  return (
    <div data-page="overview" className="mx-auto max-w-6xl">
      <SectionMotion index={0} className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{v('ov_title')}</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {v('ov_sub', { n: repos.length, machine: '{m}', ago: ago(lastSync, nowMs) })
              .split('{m}')
              .flatMap((part, i) =>
                i === 0
                  ? [part]
                  : [
                      <span key="m" className="mono">
                        <R kind="machine">{monitor.local?.machineId ?? '—'}</R>
                      </span>,
                      part,
                    ]
              )}
          </p>
        </div>
        <Confirm
          k="syncAll"
          vars={{ workspaces: repos.length, machine: monitor.local?.machineId, rulesVersion: monitor.rulesVersion ?? undefined }}
          cli="acc sync --all"
          trigger={
            <TipButton type="button" variant="default" raw="acc sync --all" disabled={repos.length === 0}>
              <Icon n="refresh" />
              {v('ov_sync_all')}
            </TipButton>
          }
        />
      </SectionMotion>

      <SectionMotion index={1}>
        <Card size="flat" render={<section />} className="mt-6" aria-labelledby="h-needs">
          <div className="flex items-center justify-between px-5 pt-4">
            <h2 id="h-needs" className="text-[15px] font-semibold">
              {v('ov_needs')}
            </h2>
            <span className="text-xs text-muted-foreground">{attention.length === 1 ? v('ov_needs_one') : v('ov_needs_n', { n: attention.length })}</span>
          </div>
          {attention.length === 0 ? (
            <div className="px-5 py-8 text-center">
              <Icon n="check" className="mx-auto size-8 text-synced" />
              <p className="mt-2 text-[13px] text-muted-foreground">{v('ov_needs_none')}</p>
            </div>
          ) : (
            <ul className="mt-2 divide-y">
              {attention.map((item) => (
                <li key={item.key} className="flex items-center gap-3 px-5 py-3">
                  <StatusBadge kind={item.tone}>{item.chip}</StatusBadge>
                  <p className="flex-1 text-[13px]">{item.body}</p>
                  <Button variant="secondary" render={<Link href={item.action.href} />} nativeButton={false}>
                    {item.action.label}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </SectionMotion>

      <Stagger as="section" className="mt-6 grid grid-cols-3 gap-4" aria-label="KPI">
        <StaggerItem>
          <Card size="flat" render={<Link href="/workspaces" />} className="block h-full p-5 hover:bg-accent/40">
            <p className="lbl">{v('ov_k_sync')}</p>
            <p className="mt-2 text-3xl font-semibold tabular-nums">
              <KpiNumber value={inSync} />
              <span className="text-lg text-muted-foreground"> / {repos.length}</span>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{handEdited ? v('ov_k_sync_sub', { n: handEdited }) : v('ov_k_sync_sub0')}</p>
          </Card>
        </StaggerItem>
        <StaggerItem>
          <Card size="flat" render={<Link href="/sessions" />} className="block h-full p-5 hover:bg-accent/40">
            <p className="lbl">{v('ov_k_sess')}</p>
            <p className="mt-2 text-3xl font-semibold tabular-nums">
              {week.length ? (
                <>
                  <KpiNumber value={Math.round((gotRules / week.length) * 100)} />
                  <span className="text-lg text-muted-foreground">%</span>
                </>
              ) : (
                '—'
              )}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {week.length ? v('ov_k_sess_sub', { got: gotRules, all: week.length, locked: lockedEdits }) : v('ov_k_sess_none')}
            </p>
          </Card>
        </StaggerItem>
        <StaggerItem>
          <Card size="flat" render={<Link href="/library/rules" />} className="block h-full p-5 hover:bg-accent/40">
            <p className="lbl">{v('ov_k_rules')}</p>
            <p className="mt-2 text-3xl font-semibold tabular-nums">
              <KpiNumber value={switches.rules.length} />
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {v('ov_k_rules_sub', { shared: sharedRules, repo: repoRules, v: monitor.rulesVersion ?? '—' })}
            </p>
          </Card>
        </StaggerItem>
      </Stagger>

      <SectionMotion as="section" index={3} className="mt-6 grid grid-cols-5 gap-4">
        <Card size="flat" className="col-span-3 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4">
            <h2 className="text-[15px] font-semibold">{v('ov_ws_title')}</h2>
            <Link className="text-[13px] text-primary hover:underline" href="/workspaces">
              {v('ov_ws_all')}
            </Link>
          </div>
          {repos.length === 0 ? (
            <div className="px-5 pb-10 text-center">
              <Icon n="folder" className="mx-auto size-8 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium">{v('ov_ws_none')}</p>
              <p className="text-xs text-muted-foreground">{v('ov_ws_none_h')}</p>
            </div>
          ) : (
            <DataTable columns={repoColumns} data={repos} getRowId={(r) => r.id} layout="auto" density="compact" rowClassName="hover:bg-accent/40" />
          )}
        </Card>
        <Card size="flat" className="col-span-2">
          <div className="flex items-center justify-between px-5 py-4">
            <h2 className="text-[15px] font-semibold">{v('ov_act_title')}</h2>
            <span className="text-xs text-muted-foreground">{v('ov_act_sub')}</span>
          </div>
          {feed.length === 0 ? (
            <div className="px-5 pb-8 text-center">
              <Icon n="activity" className="mx-auto size-8 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium">{v('ov_act_none')}</p>
              <p className="text-xs text-muted-foreground">{v('ov_act_none_h')}</p>
            </div>
          ) : (
            <ol className="space-y-4 px-5 pb-5 text-[13px]" aria-live="polite">
              {feed.map((item) => (
                <li key={item.key} className="flex gap-3">
                  <Icon n={item.icon} className={`mt-0.5 ${item.tone}`} />
                  <div className="min-w-0">
                    <p>{item.text}</p>
                    <p className="text-xs text-muted-foreground">{item.sub}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </SectionMotion>
    </div>
  );
}

/** The heaviest agent's estimated tokens, from the cache. Level is also written as text, not colour alone. */
function ContextTotal({ total }: { total: BudgetTotal | undefined }) {
  const v = useV();
  if (!total)
    return (
      <span className="text-muted-foreground" title={v('ov_ws_ctx_tip')}>
        —
      </span>
    );
  const tone = total.level === 'over' ? 'text-error' : total.level === 'warn' ? 'text-drift' : '';
  return (
    <span className={`mono ${tone}`} title={`${v('ov_ws_ctx_tip')} (${total.agentId})`} data-level={total.level}>
      {total.total >= 1000 ? `${(total.total / 1000).toFixed(1)}k` : total.total}
      {total.level === 'ok' ? '' : total.level === 'over' ? ' ▲' : ' !'}
    </span>
  );
}

function RepoList({ ids }: { ids: string[] }) {
  return (
    <>
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 ? ', ' : ''}
          <Link href={`/workspaces/${encodeURIComponent(id)}`} className="font-medium hover:underline">
            <R kind="repo">{id}</R>
          </Link>
        </span>
      ))}
    </>
  );
}

/** Replace `{ws}` in already translated text with a bold, redactable repo name. */
function withRepo(text: string, ws: string): React.ReactNode {
  return text.split('{ws}').flatMap((part, i) =>
    i === 0
      ? [part]
      : [
          <b key={`ws${i}`}>
            <R kind="repo">{ws}</R>
          </b>,
          part,
        ]
  );
}
