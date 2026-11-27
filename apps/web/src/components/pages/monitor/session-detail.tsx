'use client';

import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';
import { Icon, type IconName } from '@/components/acc/icon';
import { LiveBadge, useLiveRefresh } from '@/components/acc/live';
import { Tip } from '@/components/acc/tip';
import { BackLink } from '@/components/acc/back-link';
import { HintLine, L } from '@/components/acc/i18n';
import { R } from '@/components/acc/redact';
import { S } from '@/lib/dict/sessions';
import type { SessionDetailData, StreamRow, TimelineEvent, TimelineKind, TimelineTurn } from '@/lib/sessions';
import { CallContent, TurnReply, TurnTexts, eventText, turnText } from './session-content';
import { TimelineViewer } from './session-timeline';
import { Clock, RulesChip, StatusChip, fmtDur, toolInfo, useS } from './sessions-common';

const ICON: Record<TimelineKind, IconName> = { tool: 'wrench', mcp: 'plug', file: 'pencil', shell: 'term', sub: 'bot', compact: 'layers' };

function Dd({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div>
      <L t={S[k]!} as="dt" className="lbl" />
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

function OkChip({ e }: { e: TimelineEvent }) {
  const s = useS();
  const secs = e.ms === null ? '' : ` · ${(e.ms / 1000).toFixed(1)}s`;
  if (e.running)
    return (
      <span className="chip st-running">
        <Icon n="loader" className="pulse" />
        {s('d.running')}
      </span>
    );
  if (e.ok === false)
    return (
      <span className="chip st-error">
        <Icon n="x" />
        {s('d.failed')}
        {secs}
      </span>
    );
  if (e.ok === true || e.ms !== null)
    return (
      <span className="chip st-synced">
        <Icon n="check" />
        {s('d.ok')}
        {secs}
      </span>
    );
  return (
    <span className="mono text-muted-foreground" aria-label={s('d.unknown')}>
      —
    </span>
  );
}

function Row({ e }: { e: TimelineEvent }) {
  const s = useS();
  return (
    <div className="rounded-md border bg-muted/40">
      <div className="flex items-center gap-2 px-3 py-1.5 text-xs">
        <Icon n={ICON[e.kind]} className="text-muted-foreground" />
        <L t={S[`d.l.${e.kind}`]!} className="lbl" />
        {e.kind === 'file' ? (
          <>
            <span className="mono truncate">{e.path}</span>
            <span className="text-muted-foreground">{e.op ? s(`d.op.${e.op}`) : ''}</span>
            {e.locked ? (
              <Tip k="locked_edit" className="chip st-error">
                <Icon n="lock" />
                {s('d.fl.locked')}
              </Tip>
            ) : null}
            {e.managed ? (
              <Tip k="managed_edit" className="tag">
                {s('d.fl.managed')}
              </Tip>
            ) : null}
          </>
        ) : e.kind === 'sub' ? (
          <>
            <span className="mono">{e.name}</span>
            {e.calls !== null || e.files !== null ? (
              <span className="mono truncate text-muted-foreground">{s('d.sub.d', { c: e.calls ?? 0, f: e.files ?? 0 })}</span>
            ) : null}
          </>
        ) : e.kind === 'compact' ? (
          <span className="mono truncate text-muted-foreground">{e.pct === null ? '' : s('d.compact.d', { p: e.pct })}</span>
        ) : e.kind === 'shell' ? (
          <span className="mono">{e.name}</span>
        ) : (
          <>
            <span className="mono">{e.name}</span>
            {e.detail && e.detail !== e.name ? <span className="mono truncate text-muted-foreground">{e.detail}</span> : null}
          </>
        )}
        <span className="mono ml-auto shrink-0 text-muted-foreground">
          <Clock iso={e.at} seconds />
        </span>
        {e.kind === 'file' ? (
          e.added !== null || e.removed !== null ? (
            <span className="mono whitespace-nowrap">
              <span className="text-diff-add">+{e.added ?? 0}</span> <span className="text-diff-del">−{e.removed ?? 0}</span>
            </span>
          ) : null
        ) : e.kind === 'sub' ? (
          <span className="chip st-synced">
            <Icon n="check" />
            {s('d.ok')}
            {e.ms === null ? '' : ` · ${Math.round(e.ms / 1000)}s`}
          </span>
        ) : e.kind === 'compact' ? null : (
          <OkChip e={e} />
        )}
      </div>
      <CallContent e={e} />
    </div>
  );
}

function Counter({ k, v, tone }: { k: string; v: string | number; tone?: string }) {
  return (
    <div className="card p-3">
      <L t={S[k]!} as="p" className="lbl" />
      <p className={`mono mt-1 text-lg font-semibold ${tone ?? ''}`}>{v}</p>
    </div>
  );
}

function FileList({ items, icon, empty }: { items: { path: string; n: number }[]; icon: IconName; empty: string }) {
  if (items.length === 0) return <p className="text-xs text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-1">
      {items.map((x) => (
        <li key={x.path} className="flex items-center gap-1.5">
          <Icon n={icon} className="text-muted-foreground" />
          <span className="mono truncate text-xs">{x.path}</span>
          <span className="mono ml-auto text-xs text-muted-foreground">×{x.n}</span>
        </li>
      ))}
    </ul>
  );
}

/** Page turns plus the rows streamed since: those newer than the page's own rows go to the end of the last turn. */
function withStreamed(turns: TimelineTurn[], streamed: TimelineEvent[]): TimelineTurn[] {
  if (streamed.length === 0) return turns;
  const known = turns.reduce((m, t) => t.events.reduce((n, e) => Math.max(n, e.seq), m), 0);
  const fresh = streamed.filter((e) => e.seq > known);
  if (fresh.length === 0) return turns;
  const last = turns[turns.length - 1];
  if (!last) return [{ start: fresh[0]!.at, end: null, events: fresh, prompt: null, reply: null, thoughts: [] }];
  return [...turns.slice(0, -1), { ...last, events: [...last.events, ...fresh] }];
}

export function SessionDetailView({ data }: { data: SessionDetailData }) {
  const s = useS();
  const [toolLabel, toolIcon] = toolInfo(data.tool);
  const surface = data.surface === 'ide' ? 'IDE' : data.surface === 'cli' ? 'CLI' : '';
  const reason = data.endReason ? (['user', 'exit', 'idle', 'no-stop-event'].includes(data.endReason) ? s(`d.end.${data.endReason}`) : data.endReason) : null;
  const running = data.status === 'running';
  // Running and idle sessions can still get events; an ended one stops polling.
  // New rows arrive over SSE and are appended here; a refreshed page brings the same rows from the server, which wins.
  const [streamed, setStreamed] = useState<TimelineEvent[]>([]);
  const onRows = useCallback((rows: StreamRow[]) => {
    setStreamed((prev) => [...prev, ...rows.flatMap((r) => (r.row ? [r.row] : []))]);
  }, []);
  const since = useMemo(() => data.events.reduce((m, e) => Math.max(m, e.seq), 0), [data.events]);
  const live = useLiveRefresh({ enabled: running || data.status === 'idle', stamp: data.stamp, session: data.id, since, onRows });
  const allTurns = useMemo(() => withStreamed(data.turns, streamed), [data.turns, streamed]);
  const none = <span className="text-muted-foreground">{s('d.none')}</span>;
  const nTurns = allTurns.length;
  const c = data.counters;
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  // Search keeps a turn when its prompt, reply or any call matches, and then shows only the matching calls.
  const turns = useMemo(() => {
    if (!q) return allTurns.map((t, i) => ({ t, i, events: t.events }));
    return allTurns
      .map((t, i) => {
        const own = turnText(t).includes(q);
        const events = t.events.filter((e) => eventText(e).includes(q));
        return { t, i, events: own ? t.events : events, hit: own || events.length > 0 };
      })
      .filter((x) => x.hit);
  }, [allTurns, q]);
  const banner = data.content.state === 'off' ? 'c.ban.off' : data.content.expired ? 'c.ban.expired' : data.content.records === 0 ? 'c.ban.none' : null;
  return (
    <div data-page="session" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <BackLink />
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <Icon n={toolIcon} className="text-muted-foreground" />
              {toolLabel} {surface ? <span className="text-sm font-normal text-muted-foreground">{surface}</span> : null}
            </span>
            <span className="mono text-base font-medium text-muted-foreground">{data.id}</span>
            <span>
              <StatusChip status={data.status} prefix="d" />
            </span>
            <LiveBadge state={live} />
            {data.inferred ? (
              <span>
                <Tip k="inferred_session" className="tag">
                  {s('d.inf')}
                </Tip>
              </span>
            ) : null}
          </h1>
          <HintLine t={S['hint.d.sub']!} className="text-[13px] text-muted-foreground" />
        </div>
        <span className="mono hidden text-xs text-muted-foreground lg:inline">acc sessions show {data.id}</span>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="card xl:col-span-2" aria-labelledby="h-hdr">
          <div className="border-b px-4 py-3">
            <h2 id="h-hdr" className="text-[15px] font-semibold">
              <L t={S['d.hdr']!} />
            </h2>
          </div>
          <dl className="grid gap-x-6 gap-y-3 p-4 text-[13px] sm:grid-cols-2 lg:grid-cols-3">
            <Dd k="d.h.tool">
              <span className="inline-flex items-center gap-1.5">
                <Icon n={toolIcon} className="text-muted-foreground" />
                {toolLabel}
                {surface ? ` · ${surface}` : ''}
              </span>
            </Dd>
            <Dd k="d.h.repo">
              <Link className="mono hover:underline" href={`/workspaces/${encodeURIComponent(data.repo)}`}>
                <R kind="repo">{data.repo}</R>
              </Link>
            </Dd>
            <Dd k="d.h.branch">
              {data.branch ? (
                <span className="mono inline-flex items-center gap-1.5">
                  <Icon n="gitbranch" className="text-muted-foreground" />
                  {data.branch}
                </span>
              ) : (
                none
              )}
            </Dd>
            <Dd k="d.h.feature">
              {data.feature ? (
                <>
                  <Link className="mono hover:underline" href={`/workspaces/${encodeURIComponent(data.repo)}?tab=speckit`}>
                    {data.feature}
                  </Link>
                  <Icon n="ext" className="ml-1 inline text-muted-foreground" />
                </>
              ) : (
                none
              )}
            </Dd>
            <Dd k="d.h.start">
              <LocalDay iso={data.startedAt} nowMs={data.nowMs} />
            </Dd>
            <Dd k="d.h.end">{data.endedAt ? <LocalDay iso={data.endedAt} nowMs={data.nowMs} /> : <span className="text-running">{s('d.still')}</span>}</Dd>
            <Dd k="d.h.dur">
              <span className="mono">
                {fmtDur(data.durationMs)}
                {running ? '…' : ''}
              </span>
            </Dd>
            <Dd k="d.h.reason">{reason ?? <span className="text-muted-foreground">—</span>}</Dd>
            <Dd k="d.h.model">{data.model ? <span className="mono">{data.model}</span> : <span className="text-muted-foreground">—</span>}</Dd>
            <Dd k="d.h.mode">{data.mode ? <span className="mono">{data.mode}</span> : <span className="text-muted-foreground">—</span>}</Dd>
            <Dd k="d.h.rules">
              {data.rulesVersion ? (
                <Tip k="rulesver" className="tag mono">
                  rules@{data.rulesVersion.replace(/^rules@/, '')}
                </Tip>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </Dd>
            <Dd k="d.h.machine">
              <span className="mono">
                <R kind="machine">{data.machine}</R>
              </span>
            </Dd>
          </dl>
        </section>

        <section className="card" aria-labelledby="h-comp">
          <div className="border-b px-4 py-3">
            <h2 id="h-comp" className="text-[15px] font-semibold">
              <L t={S['d.comp']!} />
            </h2>
            <HintLine t={S['hint.d.comp']!} />
          </div>
          <div className="space-y-4 p-4 text-[13px]">
            <div>
              <p className="lbl mb-1.5">
                <L t={S['d.c.src']!} />
                <Tip k="rules_source" />
              </p>
              <RulesChip source={data.rules} prefix="d" />
              <div className="mt-2">
                {data.ruleIds.length ? (
                  <div className="flex flex-wrap gap-1">
                    {data.ruleIds.map((r) => (
                      <Link key={r} href={`/library/rules/${encodeURIComponent(r)}`} className="tag mono hover:bg-accent">
                        {r}
                      </Link>
                    ))}
                  </div>
                ) : (
                  <L
                    t={S[data.rules === 'mcp_est' || data.rules === 'files' ? 'd.c.rules.est' : 'd.c.rules.nomatch']!}
                    as="p"
                    className="text-xs text-muted-foreground"
                  />
                )}
              </div>
            </div>
            <div>
              <p className="lbl mb-1.5 flex items-center">
                <L t={S['d.c.locked']!} />
                <Tip k="locked_edit" />
              </p>
              <FileList items={data.lockedFiles} icon="lock" empty={s('d.c.clean')} />
            </div>
            <div>
              <p className="lbl mb-1.5 flex items-center">
                <L t={S['d.c.managed']!} />
                <Tip k="managed_edit" />
              </p>
              <FileList items={data.managedFiles} icon="file" empty={s('d.c.clean')} />
            </div>
            {data.lockedFiles.length || data.managedFiles.length ? (
              <Link className="btn w-full justify-center" href="/workspaces#drift">
                <Icon n="gitcompare" />
                {s('d.c.drift')}
              </Link>
            ) : null}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7" aria-label="Counters">
        <Counter k="d.k.turns" v={c.turns} />
        <Counter k="d.k.calls" v={c.calls} />
        <Counter k="d.k.fail" v={c.fail} tone={c.fail ? 'text-error' : ''} />
        <Counter k="d.k.files" v={c.files} />
        <Counter k="d.k.mcp" v={c.mcp} />
        <Counter k="d.k.sub" v={c.sub} />
        <Counter k="d.k.ctx" v={c.ctx === null ? '—' : `${c.ctx}%`} />
      </div>

      <section className="card" aria-labelledby="h-tl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            <h2 id="h-tl" className="text-[15px] font-semibold">
              <L t={S['d.tl']!} />
            </h2>
            <HintLine t={S['hint.d.tl']!} />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="chip st-synced">
              <Icon n="check" />
              <L t={S['d.ok']!} />
            </span>
            <span className="chip st-error">
              <Icon n="x" />
              <L t={S['d.failed']!} />
            </span>
            <span className="chip st-running">
              <Icon n="loader" className="pulse" />
              <L t={S['d.running']!} />
            </span>
          </div>
        </div>
        <div className="space-y-3 p-4 text-[13px]">
          {banner ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground" role="note">
              <Icon n="lock" />
              <L t={S[banner]!} />
              <Link className="ml-auto text-primary hover:underline" href="/settings/privacy">
                {s('c.ban.link')}
              </Link>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{s('c.noted')}</p>
          )}
          <input
            type="search"
            className="fld w-full max-w-md"
            placeholder={s('c.search')}
            aria-label={s('c.search')}
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
          />
          {q && turns.length === 0 ? <p className="text-xs text-muted-foreground">{s('c.nomatch')}</p> : null}
          {data.fileEventsOnly ? <L t={S['d.nocall']!} as="p" className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground" /> : null}
          <TimelineViewer total={turns.reduce((n, x) => n + x.t.events.length, 0)} ended={!running && data.status !== 'idle'}>
            {turns.map(({ t, i, events }) => (
              <details key={`${t.start}-${i}`} className="rounded-lg border" open={q ? true : i === 0 || nTurns < 3 || i === nTurns - 1}>
                <summary className="flex cursor-pointer list-none items-center gap-2 bg-muted/40 px-3 py-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <Icon n="chev" className="size-4 transition-transform [details[open]>summary_&]:rotate-90" />
                  <b className="text-[13px]">{s('d.turn', { n: i + 1 })}</b>
                  <span className="mono text-xs text-muted-foreground">
                    <Clock iso={t.start} seconds /> – {t.end ? <Clock iso={t.end} seconds /> : '…'}
                  </span>
                  <span className="ml-auto text-xs text-muted-foreground">{s('d.events', { n: t.events.length })}</span>
                </summary>
                <div className="space-y-2 p-3">
                  <TurnTexts turn={t} />
                  {events.map((e) => (
                    <Row key={e.seq} e={e} />
                  ))}
                  <TurnReply turn={t} />
                </div>
              </details>
            ))}
          </TimelineViewer>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="card overflow-hidden xl:col-span-2" aria-labelledby="h-files">
          <div className="border-b px-4 py-3">
            <h2 id="h-files" className="text-[15px] font-semibold">
              <L t={S['d.files']!} />
            </h2>
            <HintLine t={S['hint.d.files']!} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <L t={S['d.f.path']!} as="th" className="th" />
                  <L t={S['d.f.edits']!} as="th" className="th text-right" />
                  <th className="th text-right">+ / −</th>
                  <L t={S['d.f.flags']!} as="th" className="th" />
                  <L t={S['d.f.last']!} as="th" className="th" />
                </tr>
              </thead>
              <tbody>
                {data.files.map((f) => (
                  <tr key={f.path} className="hover:bg-accent/50">
                    <td className="td mono text-xs">{f.path}</td>
                    <td className="td mono text-right text-xs">{f.edits}</td>
                    <td className="td mono text-right text-xs">
                      {f.added === null && f.removed === null ? (
                        '—'
                      ) : (
                        <>
                          <span className="text-diff-add">+{f.added ?? 0}</span> <span className="text-diff-del">−{f.removed ?? 0}</span>
                        </>
                      )}
                    </td>
                    <td className="td">
                      <span className="flex gap-1">
                        {f.locked ? (
                          <Tip k="locked_edit" className="chip st-error">
                            <Icon n="lock" />
                            {s('d.fl.locked')}
                          </Tip>
                        ) : null}
                        {f.managed ? (
                          <Tip k="managed_edit" className="tag">
                            {s('d.fl.managed')}
                          </Tip>
                        ) : null}
                        {!f.managed && !f.locked ? <span className="text-muted-foreground">—</span> : null}
                      </span>
                    </td>
                    <td className="td mono text-xs text-muted-foreground">
                      <Clock iso={f.lastAt} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.files.length === 0 ? <L t={S['d.f.none']!} as="div" className="px-4 py-6 text-center text-[13px] text-muted-foreground" /> : null}
        </section>
        <section className="card h-fit p-4 text-[13px]" aria-labelledby="h-priv">
          <h2 id="h-priv" className="flex items-center gap-1.5 text-[15px] font-semibold">
            <Icon n="shield" className="text-muted-foreground" />
            <L t={S['d.priv']!} />
          </h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            {[1, 2, 3, 4].map((n) => (
              <L key={n} t={S[`d.priv.${n}`]!} as="li" />
            ))}
          </ul>
        </section>
      </div>

      <details className="card">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <Icon n="chev" className="size-4 transition-transform [details[open]>summary_&]:rotate-90" />
          <h2 className="text-[15px] font-semibold">
            <L t={S['d.dbg']!} />
          </h2>
          <span className="tag">{data.events.length}</span>
          <L t={S['d.dbg.h']!} className="ml-auto text-xs text-muted-foreground" />
        </summary>
        <div className="overflow-x-auto border-t">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th text-right">#</th>
                <L t={S['d.e.time']!} as="th" className="th" />
                <L t={S['d.e.type']!} as="th" className="th" />
                <L t={S['d.e.native']!} as="th" className="th" />
                <L t={S['d.e.tool']!} as="th" className="th" />
                <L t={S['d.f.path']!} as="th" className="th" />
                <th className="th">ok</th>
                <th className="th text-right">ms</th>
              </tr>
            </thead>
            <tbody>
              {data.events.map((e) => (
                <tr key={e.seq}>
                  <td className="td mono text-right text-xs text-muted-foreground">{e.seq}</td>
                  <td className="td mono text-xs">
                    <Clock iso={e.at} seconds />
                  </td>
                  <td className="td mono text-xs">{e.type}</td>
                  <td className="td mono text-xs text-muted-foreground">{e.native}</td>
                  <td className="td mono text-xs">{e.program ?? e.tool ?? '—'}</td>
                  <td className="td mono text-xs">{e.path ?? '—'}</td>
                  <td className="td mono text-xs">{e.ok === null ? '—' : String(e.ok)}</td>
                  <td className="td mono text-right text-xs">{e.ms ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** "Today 09:12", "Yesterday 15:02" for the header card. */
function LocalDay({ iso, nowMs }: { iso: string; nowMs: number }) {
  const s = useS();
  const day = (ms: number) => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const diff = Math.round((day(nowMs) - day(new Date(iso).getTime())) / 86_400_000);
  const label = diff <= 0 ? s('s.today') : diff === 1 ? s('s.yday') : s('s.dago', { n: diff });
  return (
    <>
      {label} <Clock iso={iso} />
    </>
  );
}
