'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { BackLink } from '@/components/acc/back-link';
import { Confirm, CopyButton } from '@/components/acc/confirm';
import { HintLine, L } from '@/components/acc/i18n';
import { Icon, type IconName } from '@/components/acc/icon';
import { R } from '@/components/acc/redact';
import { Tip } from '@/components/acc/tip';
import { restoreWorkspace, syncWorkspace, toggleTarget } from '@/lib/actions';
import { M } from '@/lib/dict/monitor';
import type { MonitorData, MRepo, MRule } from '@/lib/data/monitor';
import { ADAPTERS, ADAPTER_BADGE, Ago, MODE_TIP, StatusChip, adapterInfo, deliveryLabel, modeLabel } from './common';

export type RepoDetail = { data: MonitorData; repo: MRepo; rules: MRule[] };

const MODE_ICON: Record<string, IconName> = { always: 'infinity', glob: 'asterisk', auto: 'sparkles', manual: 'hand' };

function Switch({ target, enabled, name }: { target: string; enabled: boolean; name: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const btn = (
    <button type="button" className="sw" role="switch" aria-checked={enabled} aria-label={`${name} enabled`} disabled={pending}>
      <span></span>
    </button>
  );
  if (enabled)
    return (
      <Confirm
        k="disableTarget"
        action={async () => {
          const res = await toggleTarget(target, false);
          router.refresh();
          return res;
        }}
        trigger={btn}
      />
    );
  return (
    <button
      type="button"
      className="sw"
      role="switch"
      aria-checked={false}
      aria-label={`${name} enabled`}
      disabled={pending}
      onClick={() =>
        start(async () => {
          await toggleTarget(target, true);
          router.refresh();
        })
      }
    >
      <span></span>
    </button>
  );
}

export function RepoView({ data, repo, rules }: RepoDetail) {
  const router = useRouter();
  const { nowMs } = data;
  const files = data.files.filter((f) => f.workspaceId === repo.id);
  const drift = data.drift.filter((d) => d.workspaceId === repo.id && !d.resolvedAt);
  const runs = data.runs.filter((r) => r.workspaceId === repo.id);
  const latest = runs[0];
  const mode = modeLabel(repo.contentMode);
  const dl = deliveryLabel(repo.delivery);
  const enabledCount = data.targets.filter((t) => t.enabled).length;
  const isLatest = repo.rulesVersion !== null && repo.rulesVersion === data.rulesVersion;
  const weekAgo = nowMs - 7 * 86400_000;
  const history = runs.filter((r) => new Date(r.startedAt).getTime() >= weekAgo);
  const oldest = runs[runs.length - 1];
  const hookDetected = drift.some((d) => d.detectedBy === 'hook') || latest !== undefined;
  const ico = (t: string) => adapterInfo(t)?.name ?? t;
  const th = 'th';
  const transport = (t: 'stdio' | 'http') => <Tip k={`transport_${t}`}>{t}</Tip>;

  return (
    <div data-page="repo" className="mx-auto max-w-[1440px] space-y-4">
      <section className="card p-5" aria-labelledby="h-repo">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <BackLink />
            <div className="flex flex-wrap items-center gap-3">
              <h1 id="h-repo" className="mono text-xl font-semibold">
                <R>{repo.id}</R>
              </h1>
              <StatusChip status={repo.status} drift={repo.drift} />
              {repo.rulesVersion ? (
                <Tip k="rulesver" className="tag mono">
                  rules@{repo.rulesVersion}
                </Tip>
              ) : null}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
              <L t={M['rd.path']!} as="dt" className="text-muted-foreground" />
              <dd className="mono flex items-center gap-1.5">
                <R>{repo.displayPath}</R> <CopyButton text={repo.path} />
              </dd>
              <L t={M['rd.branch']!} as="dt" className="text-muted-foreground" />
              <dd className="mono">{repo.branch ?? '—'}</dd>
              <dt className="text-muted-foreground">
                <L t={M['rd.lastsync']!} />
                <Tip k="last_sync" />
              </dt>
              <dd>
                <Ago iso={repo.lastSyncAt} nowMs={nowMs} />
                {repo.lastMachine ? (
                  <>
                    {' '}
                    · <L t={M['rd.on']!} />{' '}
                    <span className="mono">
                      <R kind="machine">{repo.lastMachine}</R>
                    </span>
                    <Tip k="machine" />
                  </>
                ) : null}
              </dd>
              <dt className="text-muted-foreground">Stack</dt>
              <dd className="flex flex-wrap gap-1.5 text-muted-foreground">—</dd>
            </dl>
          </div>
          <div className="flex flex-col items-end gap-3">
            <dl className="grid grid-cols-3 gap-4 text-[13px]">
              <div>
                <dt className="lbl">
                  Delivery
                  <Tip k="delivery" />
                </dt>
                <dd className="mt-1 flex items-center gap-1.5">
                  <Icon n="laptop" />
                  {dl}
                </dd>
              </div>
              <div>
                <dt className="lbl">
                  <L t={M['rd.content']!} />
                  <Tip k="content" />
                </dt>
                <dd className="mono mt-1">
                  <Tip k={MODE_TIP[mode] ?? 'content'}>{mode}</Tip>
                </dd>
              </div>
              <div>
                <dt className="lbl">
                  <L t={M['rd.rulesver']!} />
                  <Tip k="rulesver" />
                </dt>
                <dd className="mono mt-1">
                  {repo.rulesVersion ?? '—'} {isLatest ? <span className="text-xs text-synced">(latest)</span> : null}
                </dd>
              </div>
            </dl>
            <div className="flex items-center gap-2">
              <span className="mono hidden text-xs text-muted-foreground lg:inline">
                <R>{`acc sync ${repo.id} --dry-run`}</R>
              </span>
              <button type="button" className="btn" onClick={() => router.refresh()}>
                <Icon n="refresh" />
                Check drift
              </button>
              <Confirm
                k="syncRepo"
                repo={repo.id}
                vars={{ adapters: data.targets.filter((t) => t.enabled).map((t) => adapterInfo(t.id)?.name ?? t.id) }}
                action={syncWorkspace.bind(null, repo.id)}
                trigger={
                  <button type="button" className="btn btn-p">
                    <Icon n="refresh" />
                    Sync repo
                  </button>
                }
              />
            </div>
          </div>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <section className="card overflow-hidden" aria-labelledby="h-ad">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div>
                <L t={M['rd.ad.t']!} as="h2" className="text-[15px] font-semibold" />
                <HintLine t={M['hint.rd.ad']!} />
              </div>
              <span className="text-xs text-muted-foreground">
                <Tip k="adapters_count" /> {enabledCount} of {data.targets.length} enabled
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th w-16">Enabled</th>
                    <th className="th">
                      Adapter
                      <Tip k="adapter" />
                    </th>
                    <th className="th">Output paths</th>
                    <th className="th">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.targets.map((t) => {
                    const a = ADAPTERS.find((x) => x.id === t.id);
                    const d = files.filter((f) => f.targetId === t.id && f.status === 'drift').length;
                    return (
                      <tr key={t.id} className={`${t.enabled ? '' : 'opacity-80'} hover:bg-accent/50`}>
                        <td className="td">
                          <Switch target={t.id} enabled={t.enabled} name={a?.name ?? t.id} />
                        </td>
                        <td className="td">
                          <span className="inline-flex items-center gap-2">
                            <span className={`grid size-5 place-items-center rounded-md text-[11px] font-semibold ${ADAPTER_BADGE[a?.chart ?? 'chart-1']}`}>
                              {a?.letter ?? t.id.slice(0, 1).toUpperCase()}
                            </span>
                            {a?.name ?? t.id}
                          </span>
                        </td>
                        <td className="td mono text-xs">{a?.out ?? '—'}</td>
                        <td className="td">
                          {!t.enabled ? (
                            <Tip k="st_disabled" className="chip st-disabled">
                              <Icon n="minus" />
                              Disabled
                            </Tip>
                          ) : d > 0 ? (
                            <Tip k="st_drift" className="chip st-drift">
                              <Icon n="alert" />
                              Drift {d}
                            </Tip>
                          ) : (
                            <Tip k="st_synced" className="chip st-synced">
                              <Icon n="check" />
                              Synced
                            </Tip>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card overflow-hidden" aria-labelledby="h-ru">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <L t={M['rd.ru.t']!} as="h2" className="text-[15px] font-semibold" />
                <HintLine t={M['hint.rd.ru']!} />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {rules.length} rules · source <span className="mono">registry/rules/</span>
                </span>
                <Link href="/library" className="text-xs text-primary hover:underline">
                  Open library
                </Link>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={th}>Rule</th>
                    <th className={th}>
                      Mode
                      <Tip k="rulemode" />
                    </th>
                    <th className={th}>Globs</th>
                    <th className={th}>
                      Scope
                      <Tip k="scope" />
                    </th>
                    <th className={th}>
                      Flags
                      <Tip k="flags" />
                    </th>
                    <th className={th}>
                      Delivered via
                      <Tip k="via" />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id} className="hover:bg-accent/50">
                      <td className="td">
                        <Link href={`/library/rules/${encodeURIComponent(r.id)}`} className="font-medium hover:underline">
                          {r.title}
                        </Link>
                        <span className="mono ml-2 text-xs text-muted-foreground">{r.id}</span>
                      </td>
                      <td className="td">
                        <Tip k={`mode_${r.activation}`} className="tag">
                          <Icon n={MODE_ICON[r.activation] ?? 'infinity'} />
                          {r.activation}
                        </Tip>
                      </td>
                      <td className={`td mono text-xs ${r.globs.length ? '' : 'text-muted-foreground'}`}>{r.globs.length ? r.globs.join(', ') : '—'}</td>
                      <td className="td">
                        <span className="inline-flex items-center gap-1">
                          <Icon n={r.scope === 'user' ? 'user' : 'folder'} />
                          {r.scope}
                        </span>
                      </td>
                      <td className={`td ${r.locked || r.critical ? '' : 'text-muted-foreground'}`}>
                        {r.locked || r.critical ? (
                          <span className="inline-flex gap-1">
                            {r.locked ? (
                              <Tip k="flag_locked" className="tag">
                                <Icon n="lock" />
                                locked
                              </Tip>
                            ) : null}
                            {r.critical ? (
                              <Tip k="flag_critical" className="tag">
                                <Icon n="shield" />
                                critical
                              </Tip>
                            ) : null}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="td">
                        {r.via === 'file' ? (
                          <Tip k="via_file" className="tag">
                            <Icon n="file" />
                            file
                          </Tip>
                        ) : (
                          <Tip k="via_mcp" className="tag">
                            <Icon n="server" />
                            MCP
                          </Tip>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rules.length === 0 ? <p className="px-4 py-8 text-center text-xs text-muted-foreground">No rules found in registry/rules/.</p> : null}
          </section>

          <section className="card overflow-hidden" aria-labelledby="h-dr">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <div className="flex items-center gap-3">
                  <L t={M['rd.dr.t']!} as="h2" className="text-[15px] font-semibold" />
                  {drift.length ? (
                    <Tip k="st_drift" className="chip st-drift">
                      <Icon n="alert" />
                      {drift.length} drifted
                    </Tip>
                  ) : (
                    <Tip k="st_synced" className="chip st-synced">
                      <Icon n="check" />
                      No drift
                    </Tip>
                  )}
                </div>
                <HintLine t={M['hint.rd.dr']!} />
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>
                  Last check <Ago iso={repo.lastSyncAt} nowMs={nowMs} /> by{' '}
                  {hookDetected && drift.some((d) => d.detectedBy === 'hook') ? <Tip k="hook_sessionStart">sessionStart</Tip> : 'sync'}
                  {drift.some((d) => d.detectedBy === 'hook') ? ' hook' : ''}
                </span>
                <button type="button" className="btn" onClick={() => router.refresh()}>
                  <Icon n="refresh" />
                  Check now
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th">Status</th>
                    <th className="th">Managed file</th>
                    <th className="th">
                      Adapter
                      <Tip k="adapter" />
                    </th>
                    <th className="th">
                      Expected
                      <Tip k="hash_expected" />
                    </th>
                    <th className="th">
                      Actual
                      <Tip k="hash_actual" />
                    </th>
                    <th className="th text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {[...files]
                    .sort((a, b) => Number(b.status === 'drift') - Number(a.status === 'drift') || a.path.localeCompare(b.path))
                    .map((f) => {
                      const ev = drift.find((d) => d.path === f.path);
                      const skipped = f.status.includes('skip');
                      const isDrift = f.status === 'drift';
                      const exp = isDrift ? (ev?.expected ?? f.hash) : f.hash;
                      const act = isDrift ? (ev?.actual ?? '—') : f.hash;
                      return (
                        <tr key={f.path} className="hover:bg-accent/50">
                          <td className="td">
                            {skipped ? (
                              <Tip k="st_skipped" className="chip st-disabled">
                                <Icon n="minus" />
                                Skipped
                              </Tip>
                            ) : isDrift ? (
                              <Tip k="st_drift" className="chip st-drift">
                                <Icon n="alert" />
                                Drift
                              </Tip>
                            ) : (
                              <Tip k="st_synced" className="chip st-synced">
                                <Icon n="check" />
                                Synced
                              </Tip>
                            )}
                          </td>
                          <td className="td mono text-xs">{f.path}</td>
                          <td className="td">{ico(f.targetId)}</td>
                          <td className={`td mono ${skipped ? 'text-muted-foreground' : ''}`}>{skipped ? '—' : exp.slice(0, 7)}</td>
                          <td className={`td mono ${skipped ? 'text-muted-foreground' : ''}`}>{skipped ? '—' : act.slice(0, 7)}</td>
                          <td className={`td text-right ${isDrift ? '' : skipped ? 'text-xs text-muted-foreground' : 'text-muted-foreground'}`}>
                            {isDrift ? (
                              <Confirm
                                k="restore"
                                repo={repo.id}
                                vars={{ files: repo.drift, rulesVersion: data.rulesVersion ?? undefined }}
                                action={restoreWorkspace.bind(null, repo.id)}
                                trigger={
                                  <button type="button" className="btn">
                                    Restore
                                  </button>
                                }
                              />
                            ) : skipped ? (
                              'tracked, not managed'
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            {files.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-muted-foreground">No managed files yet. Run acc sync for this repo.</p>
            ) : null}
            <div className="flex items-center justify-between border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
              <span>
                Restore overwrites the file from the source.{' '}
                <Link href="/workspaces#drift" className="text-primary hover:underline">
                  Review diff first
                </Link>
              </span>
              <span className="mono">
                <R>{`acc restore ${repo.id} --dry-run`}</R>
              </span>
            </div>
          </section>

          <section className="card overflow-hidden" aria-labelledby="h-mc">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <L t={M['rd.mc.t']!} as="h2" className="text-[15px] font-semibold" />
                <HintLine t={M['hint.rd.mc']!} />
              </div>
              <Link href="/mcp" className="shrink-0 text-xs text-primary hover:underline">
                All servers and hooks
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th">Kind</th>
                    <th className="th">Name</th>
                    <th className="th">
                      Transport / event
                      <Tip k="transport" />
                      <Tip k="hooks" />
                    </th>
                    {['cursor', 'kiro', 'claude-code', 'codex'].map((id) => (
                      <th key={id} className="th text-center">
                        {ico(id)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    ...data.mcp.map((s) => ({ kind: 'mcp' as const, name: s.id, detail: s.detail, transport: s.transport, event: '' })),
                    ...data.hooks.map((h) => ({ kind: 'hook' as const, name: h.event, detail: h.command, transport: 'stdio' as const, event: h.event })),
                  ].map((row) => (
                    <tr key={`${row.kind}:${row.name}`} className="hover:bg-accent/50">
                      <td className="td">
                        <span className="tag">
                          <Icon n={row.kind === 'mcp' ? 'server' : 'zap'} />
                          {row.kind === 'mcp' ? 'MCP' : 'Hook'}
                        </span>
                      </td>
                      <td className="td mono">{row.name}</td>
                      <td className="td mono text-xs">
                        {row.kind === 'mcp' ? (
                          <>
                            {transport(row.transport)} · {row.detail}
                          </>
                        ) : (
                          <>
                            <Tip k={`hook_${row.event}`}>{row.event}</Tip> → {row.detail}
                          </>
                        )}
                      </td>
                      {['cursor', 'kiro', 'claude-code', 'codex'].map((id) => {
                        const on = data.targets.find((t) => t.id === id)?.enabled ?? false;
                        return (
                          <td key={id} className="td text-center">
                            {on ? (
                              <span className="chip st-synced">
                                <Icon n="check" />
                                on
                              </span>
                            ) : (
                              <span className="chip st-disabled">
                                <Icon n="minus" />
                                off
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.mcp.length + data.hooks.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-muted-foreground">No MCP servers or hooks in the registry.</p>
            ) : null}
          </section>
        </div>

        <div className="space-y-4">
          <section className="card" aria-labelledby="h-hi">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <L t={M['rd.hi.t']!} as="h2" className="text-[15px] font-semibold" />
                <HintLine t={M['hint.rd.hi']!} />
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">last 7 days</span>
            </div>
            {history.length ? (
              <ol className="relative space-y-0 px-4 py-3 text-[13px]">
                {history.map((run, i) => {
                  const idx = runs.indexOf(run);
                  const prev = runs[idx + 1];
                  const initial = run === oldest;
                  const state = run.result === 'running' ? 'running' : run.result === 'ok' ? 'ok' : 'error';
                  const lastItem = i === history.length - 1;
                  const title = initial ? 'Initial sync' : state === 'error' ? 'Sync failed' : 'Sync ok';
                  const tail = initial
                    ? ', repo registered'
                    : state === 'ok' && prev && prev.rulesVersion !== run.rulesVersion
                      ? `, rules upgraded ${prev.rulesVersion} → ${run.rulesVersion}`
                      : state === 'ok' && run.files
                        ? `, ${run.files} written`
                        : '';
                  return (
                    <li key={run.id} className={`relative flex gap-3 ${lastItem ? '' : 'pb-4'}`}>
                      {lastItem ? null : <span className="absolute top-5 left-[7px] h-full w-px bg-border"></span>}
                      {initial || state === 'running' ? (
                        <Icon n="loader" className="z-10 mt-0.5 rounded-full bg-card text-running" />
                      ) : state === 'ok' ? (
                        <Icon n="check" className="z-10 mt-0.5 rounded-full bg-card text-synced" />
                      ) : (
                        <Icon n="x" className="z-10 mt-0.5 rounded-full bg-card text-error" />
                      )}
                      <div>
                        <p>
                          <b className="font-medium">{title}</b>
                          {tail}
                        </p>
                        <p className="mono text-xs text-muted-foreground">
                          <Ago iso={run.startedAt} nowMs={nowMs} /> · <R kind="machine">{run.machineId}</R> · rules@{run.rulesVersion}
                          {state === 'ok' && !initial ? ` · ${modeLabel(run.contentMode)}` : ''}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className="px-4 py-8 text-center">
                <Icon n="activity" className="mx-auto size-8 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">No sync runs in the last 7 days</p>
              </div>
            )}
            <div className="border-t px-4 py-2 text-xs text-muted-foreground">
              Timeline is read from <span className="mono">sync_runs</span>.
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
