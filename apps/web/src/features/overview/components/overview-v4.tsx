'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { Button } from '@acc/ui/components/button';
import { Card } from '@acc/ui/components/card';
import { Confirm } from '@/components/common/confirm';
import { Icon, type IconName } from '@/components/common/icon';
import { useV } from '@/lib/i18n/use-i18n';
import { R } from '@/components/common/redact';
import { Tip } from '@/components/common/tip';
import { KpiNumber } from '@/components/common/kpi-number';
import { syncWorkspace } from '@/lib/server/actions';
import { openDrift as openDriftEvents } from '@/lib/drift';
import type { MonitorData, MRepo } from '@/lib/server/monitor';
import type { BudgetTotal } from '@/lib/server/budget-totals';
import type { SwitchData } from '@/lib/server/switches';
import type { HookHealthRow, SessionRow } from '@/lib/server/sessions';
import { StatusBadge } from '@/components/common/status-badge';
import { Ago, StatusChip, useAgoText } from '@/components/common/repo-common';
import { storedChoice } from '@/components/common/switch-parts';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { toolInfo } from '@/components/common/sessions-common';

export interface OverviewData {
  monitor: MonitorData;
  sessions: SessionRow[];
  health: HookHealthRow[];
  switches: SwitchData;
  /** Cached context-budget total per workspace; a workspace with none has not been measured yet. */
  budget?: Record<string, BudgetTotal>;
}

interface Attention {
  key: string;
  chip: string;
  tone: 'drift' | 'error';
  body: React.ReactNode;
  action: { label: string; href: string };
}

const WEEK_DAYS = 7;

export function OverviewView({ data }: { data: OverviewData }) {
  const v = useV();
  const ago = useAgoText();
  const { monitor, sessions, health, switches } = data;
  const { repos, nowMs } = monitor;
  const openDrift = openDriftEvents(monitor);
  const driftRepos = [...new Set(openDrift.map((d) => d.workspaceId))];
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
  const silent = health.filter((h) => h.status === 'bad');
  for (const tool of [...new Set(silent.map((h) => h.tool))]) {
    const rows = silent.filter((h) => h.tool === tool);
    const name = toolInfo(tool)[0];
    attention.push({
      key: `hooks:${tool}`,
      chip: v('ov_hooks_chip'),
      tone: 'error',
      body:
        rows.length === 1
          ? v('ov_hooks_text_one', { tool: name, repo: '{repo}' })
              .split('{repo}')
              .flatMap((part, i) => (i === 0 ? [part] : [<RepoList key="repo" ids={[rows[0]?.repo ?? '']} />, part]))
          : v('ov_hooks_text', { tool: name, n: rows.length }),
      action: { label: v('ov_check'), href: '/settings/health' },
    });
  }

  const week = sessions.filter((s) => s.d < WEEK_DAYS);
  const gotRules = week.filter((s) => s.rules !== 'none').length;
  const lockedEdits = week.reduce((sum, s) => sum + s.locked, 0);
  const sharedRules = switches.rules.filter((r) => r.defaultOn).length;
  const repoRules = switches.rules.length - sharedRules;

  const rulesOn = (repo: MRepo) =>
    switches.rules.filter((rule) => rule.table[rule.global][storedChoice({ global: rule.global, workspaces: rule.workspaces }, repo.id)].on).length;

  const feed = useMemo(() => {
    const items: { key: string; at: string; icon: IconName; tone: string; text: React.ReactNode; sub: React.ReactNode }[] = [];
    for (const run of monitor.runs.slice(0, 8)) {
      const ok = run.result === 'ok';
      items.push({
        key: `run:${run.id}`,
        at: run.startedAt,
        icon: ok ? 'check' : 'x',
        tone: ok ? 'text-synced' : 'text-error',
        text: ok ? v('ov_act_sync_ok', { ws: '{ws}', n: run.files }) : v('ov_act_sync_fail', { ws: '{ws}' }),
        sub: (
          <>
            <Ago iso={run.startedAt} nowMs={nowMs} /> · rules@{run.rulesVersion}
          </>
        ),
      });
      items[items.length - 1]!.text = withRepo(items[items.length - 1]!.text as string, run.workspaceId);
    }
    for (const s of sessions.slice(0, 8)) {
      const got = s.rules !== 'none';
      items.push({
        key: `session:${s.id}`,
        at: s.startedAt,
        icon: 'messages',
        tone: got ? 'text-running' : 'text-muted-foreground',
        text: (
          <>
            {withRepo(v('ov_act_session', { tool: toolInfo(s.tool)[0], ws: '{ws}' }), s.repo)}, {got ? v('ov_act_session_rules') : v('ov_act_session_norules')}
          </>
        ),
        sub: (
          <>
            <Ago iso={s.startedAt} nowMs={nowMs} /> · {v('ov_act_calls', { n: s.calls })}
          </>
        ),
      });
    }
    for (const change of switches.history) {
      const where = change.workspaceId ? v('sw_hist_in', { ws: '{ws}' }) : v('sw_hist_global');
      const key = change.to === 'on' ? 'sw_hist_on' : change.to === 'off' ? 'sw_hist_off' : 'sw_hist_inherit';
      items.push({
        key: `switch:${change.at}:${change.id}:${change.workspaceId ?? ''}`,
        at: change.at,
        icon: 'settings',
        tone: 'text-muted-foreground',
        text: change.workspaceId ? withRepo(v(key, { id: change.id, where }), change.workspaceId) : v(key, { id: change.id, where }),
        sub: <Ago iso={change.at} nowMs={nowMs} />,
      });
    }
    return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  }, [monitor.runs, sessions, switches.history, nowMs, v]);

  return (
    <div data-page="overview" className="mx-auto max-w-6xl">
      <div className="flex items-end justify-between gap-4">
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
          action={async () => {
            let message = '';
            for (const r of repos) {
              const res = await syncWorkspace(r.id);
              message = res.message;
              if (!res.ok) return res;
            }
            return { ok: true, message };
          }}
          trigger={
            <Button type="button" variant="default" disabled={repos.length === 0}>
              <Tip raw="acc sync --all">
                <span className="inline-flex items-center gap-1.5">
                  <Icon n="refresh" />
                  {v('ov_sync_all')}
                </span>
              </Tip>
            </Button>
          }
        />
      </div>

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

      <section className="mt-6 grid grid-cols-3 gap-4" aria-label="KPI">
        <Card size="flat" render={<Link href="/workspaces" />} className="block p-5 hover:bg-accent/40">
          <p className="lbl">{v('ov_k_sync')}</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">
            <KpiNumber value={inSync} />
            <span className="text-lg text-muted-foreground"> / {repos.length}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{handEdited ? v('ov_k_sync_sub', { n: handEdited }) : v('ov_k_sync_sub0')}</p>
        </Card>
        <Card size="flat" render={<Link href="/sessions" />} className="block p-5 hover:bg-accent/40">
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
        <Card size="flat" render={<Link href="/library/rules" />} className="block p-5 hover:bg-accent/40">
          <p className="lbl">{v('ov_k_rules')}</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">
            <KpiNumber value={switches.rules.length} />
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{v('ov_k_rules_sub', { shared: sharedRules, repo: repoRules, v: monitor.rulesVersion ?? '—' })}</p>
        </Card>
      </section>

      <section className="mt-6 grid grid-cols-5 gap-4">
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
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{v('ov_ws_col_ws')}</TableHead>
                  <TableHead>{v('ov_ws_col_status')}</TableHead>
                  <TableHead className="text-right">{v('ov_ws_col_rules')}</TableHead>
                  <TableHead className="text-right">{v('ov_ws_col_ctx')}</TableHead>
                  <TableHead className="text-right">{v('ov_ws_col_last')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {repos.map((r) => (
                  <TableRow key={r.id} className="hover:bg-accent/40">
                    <TableCell className="mono">
                      <Link href={`/workspaces/${encodeURIComponent(r.id)}`} className="hover:underline">
                        <R kind="repo">{r.id}</R>
                      </Link>
                    </TableCell>
                    <TableCell>
                      {r.status === 'drift' ? <StatusBadge kind="drift">{v('ov_drift_chip')}</StatusBadge> : <StatusChip status={r.status} drift={r.drift} />}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{rulesOn(r)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <ContextTotal total={data.budget?.[r.id]} />
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      <Ago iso={r.lastSyncAt} nowMs={nowMs} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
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
      </section>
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
