'use client';

import Link from 'next/link';
import { Icon } from '@/components/acc/icon';
import { Tip } from '@/components/acc/tip';
import { Confirm } from '@/components/acc/confirm';
import { HintLine } from '@/components/acc/i18n';
import { R } from '@/components/acc/redact';
import { KpiNumber } from '@/components/kpi-number';
import { restoreWorkspace, syncWorkspace } from '@/lib/actions';
import { M } from '@/lib/dict/monitor';
import type { MonitorData } from '@/lib/data/monitor';
import { ADAPTER_BADGE, Ago, StatusChip, adapterInfo, deliveryLabel, modeLabel, useAgoText, useM, useRich } from './common';

const link = 'shrink-0 text-xs text-primary hover:underline';

export function OverviewView({ data }: { data: MonitorData }) {
  const m = useM();
  const rich = useRich();
  const ago = useAgoText();
  const { repos, targets, drift, runs, nowMs } = data;
  const open = drift.filter((d) => !d.resolvedAt);
  const count = (s: string) => repos.filter((r) => r.status === s).length;
  const disabledTargets = targets.filter((t) => !t.enabled);
  const names = disabledTargets.map((t) => adapterInfo(t.id)?.name ?? t.id).join(', ');
  const isDefault = disabledTargets.length > 0 && disabledTargets.every((t) => t.id === 'claude-code' || t.id === 'codex');
  const files = data.files.filter((f) => !f.status.includes('skip')).length;
  const skipped = data.files.filter((f) => f.status.includes('skip')).length;
  const lastCheck = runs[0]?.startedAt ?? null;
  const first = open[0];
  const driftRepos = [...new Set(open.map((d) => d.workspaceId))];
  const bannerRepo = first?.workspaceId ?? '';
  const mono = (t: string) => (
    <span className="mono">
      <R>{t}</R>
    </span>
  );

  const alertFlag = (f: string) => m(`ov.flag.${f}`);
  const events = [
    ...runs.slice(0, 5).map((run) => ({
      key: run.id,
      status: run.result === 'running' ? 'running' : run.result === 'ok' ? 'ok' : 'error',
      run,
    })),
  ];

  return (
    <div data-page="overview" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold">{m('ov.h1')}</h1>
          <p className="text-[13px] text-muted-foreground">
            {rich('ov.sub', {
              n: repos.length,
              machine: mono(data.local?.machineId ?? '—'),
              ago: ago(lastCheck, nowMs),
            })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono hidden text-xs text-muted-foreground lg:inline">acc sync --all</span>
          <button type="button" className="btn">
            <Icon n="refresh" />
            {m('ov.check')}
          </button>
          <Confirm
            k="syncAll"
            vars={{ workspaces: repos.length, machine: data.local?.machineId, rulesVersion: data.rulesVersion ?? undefined }}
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
              <button type="button" className="btn btn-p">
                <Icon n="refresh" />
                {m('ov.syncAll')}
              </button>
            }
          />
        </div>
      </div>

      {first ? (
        <div
          className="st-drift flex items-center gap-3 rounded-lg border px-4 py-3"
          style={{ borderColor: 'color-mix(in oklab,var(--c) 35%,transparent)', background: 'color-mix(in oklab,var(--c) 10%,transparent)' }}
          role="alert"
        >
          <Icon n="alert" className="size-5" />
          <p className="flex-1 text-[13px]">
            <b>{m('ov.bn.a', { n: open.length })}</b>
            {first.detectedBy === 'hook'
              ? rich('ov.bn.hook', {
                  repo: (
                    <Link href={`/workspaces/${encodeURIComponent(bannerRepo)}`} className="mono hover:underline">
                      <R>{bannerRepo}</R>
                    </Link>
                  ),
                  hook: <Tip k="hook_sessionStart">sessionStart</Tip>,
                })
              : rich('ov.bn.other', {
                  repo: (
                    <Link href={`/workspaces/${encodeURIComponent(bannerRepo)}`} className="mono hover:underline">
                      <R>{bannerRepo}</R>
                    </Link>
                  ),
                  by: first.detectedBy,
                })}
            {driftRepos.length > 1 ? m('ov.bn.more', { n: driftRepos.length - 1 }) : null}
          </p>
          <Link href="/workspaces#drift" className="btn">
            {m('ov.review')}
          </Link>
          <Confirm
            k="restore"
            repo={bannerRepo}
            vars={{ files: open.length, rulesVersion: data.rulesVersion ?? undefined }}
            action={async () => {
              let message = '';
              for (const id of driftRepos) {
                const res = await restoreWorkspace(id);
                message = res.message;
                if (!res.ok) return res;
              }
              return { ok: true, message };
            }}
            trigger={
              <button type="button" className="btn btn-p">
                {m('ov.restore')}
              </button>
            }
          />
        </div>
      ) : null}

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label={m('ov.kpi')}>
        <div className="card p-4">
          <p className="lbl">{m('ov.k1')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            <KpiNumber value={count('synced')} />
            <span className="text-base font-normal text-muted-foreground"> / {repos.length}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{m('ov.k1s', { d: count('drift'), r: count('running'), e: count('error') })}</p>
        </div>
        <div className="card p-4">
          <p className="lbl">
            {m('ov.k2')}
            <Tip k="adapter" />
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            <KpiNumber value={targets.filter((t) => t.enabled).length} />
            <span className="text-base font-normal text-muted-foreground"> / {targets.length}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {disabledTargets.length ? m('ov.k2s', { names, def: isDefault ? m('ov.k2def') : '' }) : m('ov.k2all')}
          </p>
        </div>
        <div className="card p-4">
          <p className="lbl">{m('ov.k3')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            <KpiNumber value={files} />
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{m('ov.k3s', { n: skipped })}</p>
        </div>
        <div className="card p-4">
          <p className="lbl">
            {m('ov.k4')}
            <Tip k="rulesver" />
          </p>
          <p className="mono mt-1 text-2xl font-semibold tabular-nums">{data.rulesVersion ?? '—'}</p>
          <p className="mt-1 text-xs text-muted-foreground">{m('ov.k4s', { mode: data.defaultMode, n: data.criticalRules })}</p>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <section className="card" aria-labelledby="h-ad">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-ad" className="text-[15px] font-semibold">
                  {m('ov.ad.t')}
                </h2>
                <HintLine t={M['hint.ov.ad']!} />
              </div>
              <Link href="/targets" className={link}>
                {m('ov.manage')}
              </Link>
            </div>
            <ul className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-3 [&>li]:bg-card">
              {targets.map((t) => {
                const a = adapterInfo(t.id);
                const meta = !t.enabled
                  ? m('ov.ad.off', { use: t.use })
                  : t.mode
                    ? m('ov.ad.mode', { use: t.use, mode: t.mode })
                    : t.version
                      ? m('ov.ad.meta', { use: t.use, v: t.version, n: t.workspaces })
                      : m('ov.ad.meta0', { use: t.use, n: t.workspaces });
                return (
                  <li key={t.id} className={`p-3 ${t.enabled ? '' : 'opacity-80'}`}>
                    <div className="flex items-center gap-2">
                      <span className={`grid size-6 place-items-center rounded-md text-xs font-semibold ${ADAPTER_BADGE[a?.chart ?? 'chart-1']}`}>
                        {a?.letter ?? t.id.slice(0, 1).toUpperCase()}
                      </span>
                      <b className="text-[13px]">{a?.name ?? t.id}</b>
                      {!t.enabled ? (
                        <span className="chip st-disabled ml-auto">
                          <Icon n="minus" />
                          {m('st.disabled')}
                        </span>
                      ) : t.drift > 0 ? (
                        <span className="chip st-drift ml-auto">
                          <Icon n="alert" />
                          {m('st.drift')} {t.drift}
                        </span>
                      ) : (
                        <span className="chip st-synced ml-auto">
                          <Icon n="check" />
                          {m('st.synced')}
                        </span>
                      )}
                    </div>
                    <p className="mono mt-2 text-xs text-muted-foreground">{meta}</p>
                  </li>
                );
              })}
              <li className="grid place-items-center p-3">
                <Link href="/targets" className="btn btn-g">
                  <Icon n="plus" />
                  {m('ov.ad.add')}
                </Link>
              </li>
            </ul>
          </section>

          <section className="card overflow-hidden" aria-labelledby="h-ws">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-ws" className="text-[15px] font-semibold">
                  {m('ov.ws.t')}
                </h2>
                <HintLine t={M['hint.ov.ws']!} />
              </div>
              <Link href="/workspaces" className={link}>
                {m('ov.ws.all')}
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th">{m('ov.c.status')}</th>
                    <th className="th">{m('ov.c.ws')}</th>
                    <th className="th">
                      {m('ov.c.rules')}
                      <Tip k="rulesver" />
                    </th>
                    <th className="th">
                      {m('ov.c.mode')}
                      <Tip k="content" />
                      <Tip k="delivery" />
                    </th>
                    <th className="th text-right">{m('ov.c.files')}</th>
                    <th className="th">
                      {m('ov.c.last')}
                      <Tip k="last_sync" />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {repos.map((r) => (
                    <tr key={r.id} className="hover:bg-accent/50">
                      <td className="td">
                        <StatusChip status={r.status} drift={r.drift} />
                      </td>
                      <td className="td mono">
                        <Link href={`/workspaces/${encodeURIComponent(r.id)}`} className="hover:underline">
                          <R>{r.id}</R>
                        </Link>
                      </td>
                      <td className="td mono">{r.rulesVersion ?? '—'}</td>
                      <td className="td">
                        {modeLabel(r.contentMode)} · {deliveryLabel(r.delivery)}
                      </td>
                      <td className="td text-right tabular-nums">
                        {r.status === 'error' && r.managed === 0 ? (
                          '—'
                        ) : (
                          <>
                            {r.managed}
                            {r.skipped > 0 ? <span className="text-muted-foreground"> {m('ov.skipped', { n: r.skipped })}</span> : null}
                          </>
                        )}
                      </td>
                      {r.pathMissing ? (
                        <td className="td text-error">{m('ov.nopath')}</td>
                      ) : (
                        <td className="td text-muted-foreground">{r.status === 'running' ? m('rel.now') : <Ago iso={r.lastSyncAt} nowMs={nowMs} />}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {repos.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <Icon n="folder" className="mx-auto size-8 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">{m('ov.ws.none')}</p>
                <p className="text-xs text-muted-foreground">{m('ov.ws.none.h')}</p>
              </div>
            ) : null}
          </section>
        </div>

        <div className="space-y-4">
          <section className="card" aria-labelledby="h-dr">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-dr" className="text-[15px] font-semibold">
                  {m('ov.dr.t')}
                </h2>
                <HintLine t={M['hint.ov.dr']!} />
              </div>
              <Tip k="st_drift" className="chip st-drift shrink-0">
                <Icon n="alert" />
                {m('ov.open', { n: open.length })}
              </Tip>
            </div>
            {open.length ? (
              <ul className="divide-y text-[13px]">
                {open.map((d) => (
                  <li key={d.id} className="space-y-1 px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Icon n="alert" className="text-drift" />
                      <span className="mono truncate">{d.path}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {m('ov.expected')}{' '}
                      <Tip k="hash_expected" as="span" className="mono">
                        {d.expected.slice(0, 7)}
                      </Tip>{' '}
                      · {m('ov.actual')}{' '}
                      <Tip k="hash_actual" as="span" className="mono">
                        {(d.actual ?? '—').slice(0, 7)}
                      </Tip>{' '}
                      · {alertFlag(d.flag)} · {d.detectedBy}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="px-4 py-8 text-center">
                <Icon n="check" className="mx-auto size-8 text-synced" />
                <p className="mt-2 text-sm font-medium">{m('ov.dr.none')}</p>
                <p className="text-xs text-muted-foreground">{m('ov.dr.none.h')}</p>
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="h-ev">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-ev" className="text-[15px] font-semibold">
                  {m('ov.ev.t')}
                </h2>
                <HintLine t={M['hint.ov.ev']!} />
              </div>
              <Link href="/activity" className={link}>
                {m('ov.ev.all')}
              </Link>
            </div>
            {events.length ? (
              <ol className="divide-y text-[13px]" aria-live="polite">
                {events.map(({ key, status, run }) => (
                  <li key={key} className="flex gap-3 px-4 py-2.5">
                    {status === 'running' ? (
                      <Icon n="loader" className="mt-0.5 animate-spin text-running" />
                    ) : status === 'ok' ? (
                      <Icon n="check" className="mt-0.5 text-synced" />
                    ) : (
                      <Icon n="x" className="mt-0.5 text-error" />
                    )}
                    <div className="min-w-0">
                      <p>
                        {status === 'running'
                          ? m('ov.ev.start')
                          : status === 'ok'
                            ? run.files
                              ? m('ov.ev.ok', { n: run.files })
                              : m('ov.ev.ok0')
                            : m('ov.ev.fail')}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        <R>{run.workspaceId}</R> · rules@{run.rulesVersion} · <Ago iso={run.startedAt} nowMs={nowMs} />
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="px-4 py-8 text-center">
                <Icon n="activity" className="mx-auto size-8 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">{m('ov.ev.none')}</p>
                <p className="text-xs text-muted-foreground">{m('ov.ev.none.h')}</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
