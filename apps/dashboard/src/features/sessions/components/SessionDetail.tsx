import { scrollToFragment } from '@/lib/scroll-to-fragment';
import { LiveWorkflow } from './WorkflowGraph';
import { AppLink as Link } from '@/components/common/AppLink';
import { useCallback, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Icon, type IconName } from '@/components/common/Icon';
import { LiveBadge, useLiveRefresh } from '@/components/common/Live';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Badge, badgeVariants } from '@/components/ui/badge';
import { Tag } from '@/components/ui/tag';
import { cn } from '@/lib/utils';
import { BackLink } from '@/components/common/BackLink';
import { HintLine, L } from '@/hooks/useT';
import { R } from '@/components/common/Redact';
import { S } from '@/lib/i18n/sessions';
import { applyStream, mergeFiles } from '@/features/sessions/lib/timeline';
import type { SessionDetailData, SessionFile, SessionLive, StreamRow } from '@/services/api/types';
import type { HandoffCard } from '@/services/api/types';
import { RecallList, type SessionRecalls } from '@/components/common/RecallList';
import { useLocale } from '@/hooks/usePrefs';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion, Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { LabelSortHead } from './SortHead';
import { HandoffCardView } from '@/components/common/HandoffCard';
import { eventText, turnText } from './SessionContent';
import { TimelineViewer } from './SessionTimeline';
import { Clock, RulesChip, StatusChip, fmtDur, toolInfo, useS } from '@/components/common/SessionsCommon';

function Dd({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div>
      <L t={S[k]!} as="dt" className="lbl" />
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

/** The token counts the agent reported, or a dash when it reported none. */
function TokenLine({ counts, s }: { counts: SessionDetailData['tokens']; s: (key: string, vars?: Record<string, string | number>) => string }) {
  const parts: [string, number | null][] = [
    ['d.tok.in', counts.input],
    ['d.tok.out', counts.output],
    ['d.tok.cr', counts.cacheRead],
    ['d.tok.cw', counts.cacheWrite],
    ['d.tok.re', counts.reasoning],
  ];
  const known = parts.filter((part): part is [string, number] => part[1] !== null);
  if (known.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="mono">
      {known.map(([key, value], i) => (
        <span key={key}>
          {i > 0 ? ' · ' : ''}
          {s(key)} {value.toLocaleString('en-US')}
        </span>
      ))}
    </span>
  );
}

function Counter({ k, v, tone }: { k: string; v: string | number; tone?: string }) {
  return (
    <Card size="flat" className="p-3">
      <L t={S[k]!} as="p" className="lbl" />
      <p className={`mono mt-1 text-lg font-semibold ${tone ?? ''}`}>{v}</p>
    </Card>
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

export function SessionDetailView({
  data,
  handoff,
  recalls,
  embedded = false,
  fill = false,
}: {
  data: SessionDetailData;
  handoff?: HandoffCard;
  recalls?: SessionRecalls;
  /** Shown inside another page (the Agents page) that has its own `h1`: the heading is an `h2` and the back link is left out. */
  embedded?: boolean;
  /** With `embedded`: the timeline takes the height of its parent and is the only thing that scrolls (the Agents page). */
  fill?: boolean;
}) {
  const Heading = embedded ? 'h2' : 'h1';
  const s = useS();
  const [toolLabel, toolIcon] = toolInfo(data.tool);
  const surface = data.surface === 'ide' ? 'IDE' : data.surface === 'cli' ? 'CLI' : '';
  const reason = data.endReason ? (['user', 'exit', 'idle', 'no-stop-event'].includes(data.endReason) ? s(`d.end.${data.endReason}`) : data.endReason) : null;
  // One client store: the page's own turns, plus every row and turn event that arrived over the stream, plus the live
  // status and counters. Nothing here asks the server to render the page again; that happens once, when the session ends.
  const [streamed, setStreamed] = useState<StreamRow[]>([]);
  const [liveInfo, setLiveInfo] = useState<SessionLive | null>(null);
  const [updates, setUpdates] = useState<StreamRow[]>([]);
  const onRows = useCallback((rows: StreamRow[]) => setStreamed((prev) => [...prev, ...rows]), []);
  // A reply that streams sends many updates for one seq; only the newest matters.
  const onUpdate = useCallback((row: StreamRow) => setUpdates((prev) => [...prev.filter((u) => u.seq !== row.seq), row]), []);
  const since = useMemo(() => data.events.reduce((m, e) => Math.max(m, e.seq), 0), [data.events]);
  const info = liveInfo && liveInfo.maxSeq >= since ? liveInfo : null;
  const status = info?.status ?? data.status;
  const running = status === 'running';
  // Rows shown as running now, from the page and the stream, so a reconnect asks to hear about their end.
  const open = useMemo(() => {
    const seqs: number[] = [];
    for (const t of applyStream(data.turns, streamed, since, updates)) {
      for (const e of t.events) if (e.running) seqs.push(e.seq);
      for (const seq of Object.keys(t.live ?? {})) seqs.push(Number(seq));
    }
    return seqs;
  }, [data.turns, streamed, since, updates]);
  const live = useLiveRefresh({
    enabled: data.status === 'running' || data.status === 'idle',
    stamp: data.stamp,
    session: data.id,
    since,
    open,
    onRows,
    onSession: setLiveInfo,
    onUpdate,
  });
  const allTurns = useMemo(() => applyStream(data.turns, streamed, since, updates), [data.turns, streamed, since, updates]);
  const files = useMemo(() => mergeFiles(data.files, allTurns, since), [data.files, allTurns, since]);
  const endedAt = info ? info.endedAt : data.endedAt;
  const durationMs = info ? Math.max(0, new Date(info.endedAt ?? info.lastEventAt).getTime() - new Date(data.startedAt).getTime()) : data.durationMs;
  const none = <span className="text-muted-foreground">{s('d.none')}</span>;
  const nTurns = allTurns.length;
  const c = info?.counters ?? data.counters;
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
    <div data-page="session" className={fill ? 'flex h-full min-h-0 flex-col' : embedded ? 'space-y-4' : 'mx-auto max-w-[1440px] space-y-4'}>
      {embedded ? null : (
        <>
          <SectionMotion index={0} className="flex flex-wrap items-end justify-between gap-3">
            <div>
              {embedded ? null : <BackLink />}
              <Heading className="flex flex-wrap items-center gap-2 text-xl font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <Icon n={toolIcon} className="text-muted-foreground" />
                  {toolLabel} {surface ? <span className="text-sm font-normal text-muted-foreground">{surface}</span> : null}
                </span>
                <span className="mono text-base font-medium text-muted-foreground">{data.id}</span>
                <span>
                  <StatusChip status={status} prefix="d" />
                </span>
                <LiveBadge state={live} />
                {data.inferred ? (
                  <span>
                    <Tip k="inferred_session" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }))}>
                      {s('d.inf')}
                    </Tip>
                  </span>
                ) : null}
                {data.imported ? (
                  <Badge variant="secondary" title={s('d.importedHint')}>
                    {s('d.imported')}
                  </Badge>
                ) : null}
                {data.subagent ? (
                  <Badge variant="tag" title={data.subagent}>
                    {s('d.subrun')}: {data.subagent}
                  </Badge>
                ) : null}
              </Heading>
              {data.parent ? (
                <p className="mt-0.5 text-[13px] text-muted-foreground">
                  {s('d.subof')}{' '}
                  <Link className="mono hover:underline" href={`/sessions/${encodeURIComponent(data.parent.id)}`}>
                    {data.parent.id}
                  </Link>
                </p>
              ) : null}
              {data.title ? (
                <p className="mt-0.5 text-sm font-medium">
                  <R>{data.title}</R>
                </p>
              ) : null}
              <HintLine t={S['hint.d.sub']!} className="text-[13px] text-muted-foreground" />
            </div>
            <span className="mono hidden text-xs text-muted-foreground lg:inline">acc sessions show {data.id}</span>
          </SectionMotion>

          <SectionMotion index={1} className="grid gap-4 xl:grid-cols-3">
            <Card size="flat" render={<section />} className="xl:col-span-2" aria-labelledby="h-hdr">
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
                <Dd k="d.h.end">{endedAt ? <LocalDay iso={endedAt} nowMs={data.nowMs} /> : <span className="text-running">{s('d.still')}</span>}</Dd>
                <Dd k="d.h.dur">
                  <span className="mono">
                    {fmtDur(durationMs)}
                    {running ? '…' : ''}
                  </span>
                </Dd>
                <Dd k="d.h.reason">{reason ?? <span className="text-muted-foreground">—</span>}</Dd>
                <Dd k="d.h.model">{data.model ? <span className="mono">{data.model}</span> : <span className="text-muted-foreground">—</span>}</Dd>
                <Dd k="d.h.mode">{data.mode ? <span className="mono">{data.mode}</span> : <span className="text-muted-foreground">—</span>}</Dd>
                <Dd k="d.h.rules">
                  {data.rulesVersion ? (
                    <Tip k="rulesver" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'mono')}>
                      rules@{data.rulesVersion.replace(/^rules@/, '')}
                    </Tip>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </Dd>
                <Dd k="d.h.tokens">
                  <TokenLine counts={data.tokens} s={s} />
                  {data.tokensWithSubagents ? (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {s('d.tok.all')}: <TokenLine counts={data.tokensWithSubagents} s={s} />
                    </span>
                  ) : null}
                </Dd>
                <Dd k="d.h.machine">
                  <span className="mono">
                    <R kind="machine">{data.machine}</R>
                  </span>
                </Dd>
              </dl>
              {data.subagents.length > 0 ? (
                <details className="border-t px-4 py-3 text-[13px]">
                  <summary className="cursor-pointer font-medium">{s('d.subs', { n: data.subagents.length })}</summary>
                  <ul className="mt-2 space-y-1">
                    {data.subagents.map((run) => (
                      <li key={run.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <Link className="mono hover:underline" href={`/sessions/${encodeURIComponent(run.id)}`}>
                          {run.id}
                        </Link>
                        <span className="max-w-[40ch] truncate">
                          <R>{run.label}</R>
                        </span>
                        <span className="text-muted-foreground">{s('d.subturns', { n: run.turns })}</span>
                        {run.tokens !== null ? (
                          <span className="mono text-muted-foreground">{s('s.tokens', { n: run.tokens.toLocaleString('en-US') })}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </Card>

            <Card size="flat" render={<section />} aria-labelledby="h-comp">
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
                          <Link
                            key={r}
                            href={`/library/rules/${encodeURIComponent(r)}`}
                            className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'mono hover:bg-accent')}
                          >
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
                  <Button variant="secondary" className="w-full justify-center" render={<Link href="/workspaces#drift" />} nativeButton={false}>
                    <Icon n="gitcompare" />
                    {s('d.c.drift')}
                  </Button>
                ) : null}
              </div>
            </Card>
          </SectionMotion>

          {handoff ? (
            <SectionMotion index={2}>
              <HandoffCardView card={handoff} />
            </SectionMotion>
          ) : null}

          {recalls ? (
            <SectionMotion index={3}>
              <SessionMemoryLoaded recalls={recalls} />
            </SectionMotion>
          ) : null}

          <Stagger className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7" aria-label="Counters">
            <StaggerItem>
              <Counter k="d.k.turns" v={c.turns} />
            </StaggerItem>
            <StaggerItem>
              <Counter k="d.k.calls" v={c.calls} />
            </StaggerItem>
            <StaggerItem>
              <Counter k="d.k.fail" v={c.fail} tone={c.fail ? 'text-error' : ''} />
            </StaggerItem>
            <StaggerItem>
              <Counter k="d.k.files" v={c.files} />
            </StaggerItem>
            <StaggerItem>
              <Counter k="d.k.mcp" v={c.mcp} />
            </StaggerItem>
            <StaggerItem>
              <Counter k="d.k.sub" v={c.sub} />
            </StaggerItem>
            <StaggerItem>
              <Counter k="d.k.ctx" v={c.ctx === null ? '—' : `${c.ctx}%`} />
            </StaggerItem>
          </Stagger>
        </>
      )}

      {/* With `fill` the timeline is the flex child that takes the remaining height, so the motion box passes it on. */}
      <SectionMotion index={embedded ? 0 : 5} className={cn(fill && 'flex min-h-0 flex-1 flex-col')}>
        <Card
          size="flat"
          render={<section />}
          className={cn(embedded && 'rounded-none border-0 bg-transparent', fill && 'flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0')}
          aria-labelledby="h-tl"
        >
          <div className={cn('flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3', embedded && 'sr-only')}>
            <div>
              <h2 id="h-tl" className="text-[15px] font-semibold">
                <L t={S['d.tl']!} />
              </h2>
              <HintLine t={S['hint.d.tl']!} />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <StatusBadge kind="synced">
                <Icon n="check" />
                <L t={S['d.ok']!} />
              </StatusBadge>
              <StatusBadge kind="error">
                <Icon n="x" />
                <L t={S['d.failed']!} />
              </StatusBadge>
              <StatusBadge kind="running">
                <Icon n="loader" className="pulse" />
                <L t={S['d.running']!} />
              </StatusBadge>
            </div>
          </div>
          <div className={cn('text-[13px]', fill ? 'flex min-h-0 flex-1 flex-col gap-3 px-4 py-3' : cn('space-y-3', embedded ? 'py-1' : 'p-4'))}>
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
            <Input
              type="search"
              className="w-full max-w-md"
              placeholder={s('c.search')}
              aria-label={s('c.search')}
              value={query}
              onChange={(ev) => setQuery(ev.target.value)}
            />
            {q && turns.length === 0 ? <p className="text-xs text-muted-foreground">{s('c.nomatch')}</p> : null}
            {data.fileEventsOnly ? <L t={S['d.nocall']!} as="p" className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground" /> : null}
            <LiveWorkflow id={data.id} />
            {data.alerts?.map((a) => (
              <aside ref={scrollToFragment} key={a.id} id={'alert-' + a.id} className="rounded-lg border p-3 text-xs">
                <strong className={a.severity === 'critical' ? 'text-error' : 'text-drift'}>
                  {a.kind} · {a.reason}
                </strong>
                {Object.entries(a.evidence).map(([k, v]) => (
                  <p key={k} className="break-all">
                    {k} · {Array.isArray(v) ? v.join(', ') : v}
                  </p>
                ))}
              </aside>
            ))}
            <TimelineViewer
              fill={fill}
              turns={turns}
              count={nTurns}
              total={turns.reduce((n, x) => n + x.events.length, 0)}
              ended={!running && status !== 'idle'}
              searching={q !== ''}
              head={
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <Icon n={toolIcon} className="text-muted-foreground" />
                    {toolLabel}
                    {surface ? <span className="text-sm font-normal text-muted-foreground">{surface}</span> : null}
                  </span>
                  <span className="mono text-sm font-normal text-muted-foreground">
                    <R kind="repo">{data.repo}</R>
                  </span>
                  <StatusChip status={status} prefix="d" />
                  <LiveBadge state={live} />
                </>
              }
            />
          </div>
        </Card>
      </SectionMotion>

      {embedded ? null : (
        <>
          <SectionMotion index={6} className="grid gap-4 xl:grid-cols-3">
            <Card size="flat" render={<section />} className="overflow-hidden xl:col-span-2" aria-labelledby="h-files">
              <div className="border-b px-4 py-3">
                <h2 id="h-files" className="text-[15px] font-semibold">
                  <L t={S['d.files']!} />
                </h2>
                <HintLine t={S['hint.d.files']!} />
              </div>
              <DataTable
                columns={FILE_COLUMNS}
                data={files}
                getRowId={(f) => f.path}
                layout="auto"
                density="compact"
                rowClassName="hover:bg-accent/50"
                empty={<L t={S['d.f.none']!} />}
              />
            </Card>
            <Card size="flat" render={<section />} className="h-fit p-4 text-[13px]" aria-labelledby="h-priv">
              <h2 id="h-priv" className="flex items-center gap-1.5 text-[15px] font-semibold">
                <Icon n="shield" className="text-muted-foreground" />
                <L t={S['d.priv']!} />
              </h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                {[1, 2, 3, 4].map((n) => (
                  <L key={n} t={S[`d.priv.${n}`]!} as="li" />
                ))}
              </ul>
            </Card>
          </SectionMotion>

          <SectionMotion index={7}>
            <DebugEvents events={data.events} />
          </SectionMotion>
        </>
      )}
    </div>
  );
}

function FileEdits({ f }: { f: SessionFile }) {
  const s = useS();
  if (f.edits !== 0) return <>{f.edits}</>;
  return (
    <Tip k="from_git" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }))}>
      {s('d.f.git')}
    </Tip>
  );
}

function FileFlags({ f }: { f: SessionFile }) {
  const s = useS();
  return (
    <span className="flex gap-1">
      {f.locked ? (
        <StatusBadge kind="error" tip="locked_edit">
          <Icon n="lock" />
          {s('d.fl.locked')}
        </StatusBadge>
      ) : null}
      {f.managed ? (
        <Tip k="managed_edit" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }))}>
          {s('d.fl.managed')}
        </Tip>
      ) : null}
      {!f.managed && !f.locked ? <span className="text-muted-foreground">—</span> : null}
    </span>
  );
}

/** Files the session touched. Path, edits and last change sort on the client; the list is short. */
const FILE_COLUMNS: DataTableColumnDef<SessionFile>[] = [
  {
    id: 'path',
    accessorFn: (f) => f.path,
    header: ({ column }) => <LabelSortHead column={column} k="d.f.path" />,
    cell: ({ row }) => row.original.path,
    meta: { cellClassName: 'mono text-xs' },
  },
  {
    id: 'edits',
    accessorFn: (f) => f.edits,
    sortDescFirst: true,
    header: ({ column }) => <LabelSortHead column={column} k="d.f.edits" />,
    cell: ({ row }) => <FileEdits f={row.original} />,
    meta: { align: 'right', cellClassName: 'mono text-xs' },
  },
  {
    id: 'diff',
    enableSorting: false,
    header: () => '+ / −',
    cell: ({ row }) => {
      const f = row.original;
      if (f.added === null && f.removed === null) return '—';
      return (
        <>
          <span className="text-diff-add">+{f.added ?? 0}</span> <span className="text-diff-del">−{f.removed ?? 0}</span>
        </>
      );
    },
    meta: { align: 'right', cellClassName: 'mono text-xs' },
  },
  {
    id: 'flags',
    enableSorting: false,
    header: () => <L t={S['d.f.flags']!} />,
    cell: ({ row }) => <FileFlags f={row.original} />,
  },
  {
    id: 'last',
    accessorFn: (f) => f.lastAt,
    sortDescFirst: true,
    header: ({ column }) => <LabelSortHead column={column} k="d.f.last" />,
    cell: ({ row }) => <Clock iso={row.original.lastAt} />,
    meta: { cellClassName: 'mono text-xs text-muted-foreground' },
  },
];

type DebugEvent = SessionDetailData['events'][number];

/** Raw hook events. `#`, type, tool and ms sort on the client; the rest are plain text columns. */
const EVENT_COLUMNS: DataTableColumnDef<DebugEvent>[] = [
  {
    id: 'seq',
    accessorFn: (e) => e.seq,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} sortLabel="#">
        #
      </DataTableColumnHeader>
    ),
    cell: ({ row }) => row.original.seq,
    meta: { align: 'right', cellClassName: 'mono text-xs text-muted-foreground' },
  },
  {
    id: 'time',
    enableSorting: false,
    header: () => <L t={S['d.e.time']!} />,
    cell: ({ row }) => <Clock iso={row.original.at} seconds />,
    meta: { cellClassName: 'mono text-xs' },
  },
  {
    id: 'type',
    accessorFn: (e) => e.type,
    header: ({ column }) => <LabelSortHead column={column} k="d.e.type" />,
    cell: ({ row }) => row.original.type,
    meta: { cellClassName: 'mono text-xs' },
  },
  {
    id: 'native',
    enableSorting: false,
    header: () => <L t={S['d.e.native']!} />,
    cell: ({ row }) => row.original.native,
    meta: { cellClassName: 'mono text-xs text-muted-foreground' },
  },
  {
    id: 'tool',
    accessorFn: (e) => e.program ?? e.tool ?? '',
    header: ({ column }) => <LabelSortHead column={column} k="d.e.tool" />,
    cell: ({ row }) => row.original.program ?? row.original.tool ?? '—',
    meta: { cellClassName: 'mono text-xs' },
  },
  {
    id: 'path',
    enableSorting: false,
    header: () => <L t={S['d.f.path']!} />,
    cell: ({ row }) => row.original.path ?? '—',
    meta: { cellClassName: 'mono text-xs' },
  },
  {
    id: 'ok',
    enableSorting: false,
    header: () => 'ok',
    cell: ({ row }) => (row.original.ok === null ? '—' : String(row.original.ok)),
    meta: { cellClassName: 'mono text-xs' },
  },
  {
    id: 'ms',
    accessorFn: (e) => e.ms ?? -1,
    sortDescFirst: true,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} sortLabel="ms">
        ms
      </DataTableColumnHeader>
    ),
    cell: ({ row }) => row.original.ms ?? '—',
    meta: { align: 'right', cellClassName: 'mono text-xs' },
  },
];

const EVENT_PREVIEW = 200;

function DebugEvents({ events }: { events: SessionDetailData['events'] }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  // Long sessions have thousands of events; render the first rows so the panel opens without a long task.
  const rows = all ? events : events.slice(0, EVENT_PREVIEW);
  return (
    <Collapsible render={<Card size="flat" />} open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex w-full cursor-pointer list-none items-center gap-2 px-4 py-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <Icon n="chev" className={cn('size-4 transition-transform', open && 'rotate-90')} />
        <h2 className="text-[15px] font-semibold">
          <L t={S['d.dbg']!} />
        </h2>
        <Tag>{events.length}</Tag>
        <L t={S['d.dbg.h']!} className="ml-auto text-xs text-muted-foreground" />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t">
        <DataTable columns={EVENT_COLUMNS} data={rows} getRowId={(e) => String(e.seq)} layout="auto" density="compact" />
        {rows.length < events.length ? (
          <div className="border-t px-4 py-2">
            <Button type="button" variant="link" size="xs" className="h-auto px-0" onClick={() => setAll(true)}>
              Show all {events.length} events
            </Button>
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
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

const MEMORY_LOADED = {
  title: { en: 'Memory loaded', vi: 'Memory đã nạp' },
  hint: {
    en: 'The memories ACC handed to this session: at the start through the hook, and when the agent asked.',
    vi: 'Các mục trí nhớ ACC đã đưa vào phiên này: lúc bắt đầu qua hook, và khi agent hỏi.',
  },
  empty: { en: 'No memory was loaded into this session.', vi: 'Chưa có memory nào được nạp vào phiên này.' },
};

function SessionMemoryLoaded({ recalls }: { recalls: SessionRecalls }) {
  const lang = useLocale();
  return (
    <RecallList
      id="s-memory-loaded"
      title={MEMORY_LOADED.title[lang]}
      description={MEMORY_LOADED.hint[lang]}
      empty={MEMORY_LOADED.empty[lang]}
      nowMs={recalls.nowMs}
      hideSession
      items={recalls.rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt,
        path: row.path,
        rank: row.rank,
        score: row.score,
        memoryId: row.memoryId,
        text: row.text,
        type: row.type,
      }))}
    />
  );
}
