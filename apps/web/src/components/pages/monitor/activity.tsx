'use client';

import Link from 'next/link';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { Icon } from '@/components/acc/icon';
import { R } from '@/components/acc/redact';
import type { MonitorData } from '@/lib/data/monitor';

type Range = '24h' | '7d' | '30d';
const HOURS: Record<Range, number> = { '24h': 24, '7d': 168, '30d': 720 };
const FILTERS = [
  ['sessions', 'Sessions'],
  ['sync', 'Sync'],
  ['drift', 'Drift'],
  ['mcp', 'MCP calls'],
] as const;
type Filter = (typeof FILTERS)[number][0];

const p2 = (n: number) => String(n).padStart(2, '0');

export function ActivityView({ data }: { data: MonitorData }) {
  const [range, setRange] = useState<Range>('7d');
  const [on, setOn] = useState<Record<Filter, boolean>>({ sessions: true, sync: true, drift: true, mcp: false });
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
  const since = data.nowMs - HOURS[range] * 3600_000;
  const runs = data.runs.filter((r) => new Date(r.startedAt).getTime() >= since);
  const ok = runs.filter((r) => r.result === 'ok').length;
  const running = runs.filter((r) => r.result === 'running').length;
  const err = runs.length - ok - running;
  const events = data.drift;
  const resolved = events.filter((e) => e.resolvedAt).length;

  const timeline = useMemo(() => {
    const items: { key: string; at: number; iso: string; kind: 'sync' | 'drift'; run?: (typeof runs)[number]; ev?: (typeof events)[number] }[] = [];
    if (on.sync) for (const run of runs) items.push({ key: run.id, at: new Date(run.startedAt).getTime(), iso: run.startedAt, kind: 'sync', run });
    if (on.drift)
      for (const ev of events)
        if (ev.resolvedAt && new Date(ev.resolvedAt).getTime() >= since)
          items.push({ key: ev.id, at: new Date(ev.resolvedAt).getTime(), iso: ev.resolvedAt, kind: 'drift', ev });
    return items.sort((a, b) => b.at - a.at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, on.sync, on.drift, range]);

  const days = useMemo(() => {
    const out: { label: string; items: typeof timeline }[] = [];
    const fmt = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
    const today = new Date(data.nowMs);
    const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    for (const item of timeline) {
      const d = new Date(item.at);
      const diff = Math.round(
        (new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000
      );
      const label = key(d) === key(today) ? `Today · ${fmt(d)}` : diff === 1 ? `Yesterday · ${fmt(d)}` : fmt(d);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(item);
      else out.push({ label, items: [item] });
    }
    return out;
  }, [timeline, data.nowMs]);

  const dayNames = useMemo(() => {
    if (!mounted) return [] as string[];
    return Array.from({ length: 7 }, (_, i) => new Date(data.nowMs - (6 - i) * 86400000).toLocaleDateString('en-GB', { weekday: 'short' }));
  }, [mounted, data.nowMs]);

  const kpi = (label: string, value: number | string, sub: string) => (
    <div className="card p-4">
      <p className="lbl">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{sub}</p>
    </div>
  );

  return (
    <div data-page="activity" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold">
            Activity <span className="tag ml-2 align-middle">Phase 2 · telemetry opt-in</span>
          </h1>
          <p className="text-[13px] text-muted-foreground">
            Sessions, sync runs, drift and MCP usage. Metadata only: no prompts, code or tool output are collected.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="seg" role="tablist" aria-label="Range">
            {(['24h', '7d', '30d'] as const).map((r) => (
              <button key={r} type="button" role="tab" aria-selected={range === r} onClick={() => setRange(r)}>
                {r === '24h' ? '24 h' : r === '7d' ? '7 d' : '30 d'}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => void navigator.clipboard?.writeText(JSON.stringify({ range, runs, driftEvents: events }, null, 2))}
          >
            <Icon n="copy" />
            Export JSON
          </button>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Key numbers">
        {kpi('Agent sessions', 0, 'No telemetry recorded')}
        {kpi('Sync runs', runs.length, `${ok} ok · ${running} running · ${err} error`)}
        {kpi('MCP calls', 0, 'No telemetry recorded')}
        {kpi('Hand-edit drift events', events.length, `${resolved} resolved`)}
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="card xl:col-span-2" aria-labelledby="h-ch">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-ch" className="text-[15px] font-semibold">
              Sessions per day by adapter
            </h2>
            <ul className="flex gap-3 text-xs text-muted-foreground" aria-label="Legend">
              <li className="flex items-center gap-1">
                <i className="size-2 rounded-sm bg-chart-1"></i>Cursor
              </li>
              <li className="flex items-center gap-1">
                <i className="size-2 rounded-sm bg-chart-2"></i>Kiro
              </li>
              <li className="flex items-center gap-1">
                <i className="size-2 rounded-sm bg-chart-3"></i>AGENTS.md CLIs
              </li>
            </ul>
          </div>
          <div className="p-4">
            <svg
              viewBox="0 0 640 200"
              className="h-52 w-full"
              role="img"
              aria-label="Stacked bar chart of sessions per day for the last 7 days. No sessions recorded."
            >
              <g stroke="currentColor" className="text-border" strokeWidth="1">
                <line x1="30" y1="20" x2="640" y2="20" />
                <line x1="30" y1="70" x2="640" y2="70" />
                <line x1="30" y1="120" x2="640" y2="120" />
                <line x1="30" y1="170" x2="640" y2="170" />
              </g>
              <g className="fill-muted-foreground" fontSize="10">
                <text x="0" y="24">
                  20
                </text>
                <text x="0" y="74">
                  13
                </text>
                <text x="0" y="124">
                  7
                </text>
                <text x="0" y="174">
                  0
                </text>
                {dayNames.map((d, i) => (
                  <text key={i} x={62 + i * 84} y="190">
                    {d}
                  </text>
                ))}
              </g>
            </svg>
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">View as table</summary>
              <table className="mt-2 w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th">Day</th>
                    <th className="th text-right">Cursor</th>
                    <th className="th text-right">Kiro</th>
                    <th className="th text-right">CLI</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {dayNames.map((d, i) => (
                    <tr key={i}>
                      <td className="td">{d}</td>
                      <td className="td text-right">0</td>
                      <td className="td text-right">0</td>
                      <td className="td text-right">0</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
            <p className="mt-2 text-xs text-muted-foreground">No agent sessions are recorded yet. Session telemetry is a Phase 2 opt-in.</p>
          </div>
        </section>

        <section className="card" aria-labelledby="h-top">
          <div className="border-b px-4 py-3">
            <h2 id="h-top" className="text-[15px] font-semibold">
              Most requested via MCP
            </h2>
          </div>
          <div className="px-4 py-8 text-center">
            <Icon n="server" className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium">No MCP calls recorded</p>
            <p className="text-xs text-muted-foreground">Counts appear here once MCP telemetry is switched on.</p>
          </div>
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            Counts of <span className="mono">mcp_calls</span>; no content stored.
          </p>
        </section>
      </div>

      <section className="card" aria-labelledby="h-tl">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <h2 id="h-tl" className="mr-2 text-[15px] font-semibold">
            Timeline
          </h2>
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" className="fchip" aria-pressed={on[k]} onClick={() => setOn((s) => ({ ...s, [k]: !s[k] }))}>
              {label}
            </button>
          ))}
          <span className="ml-2 text-xs text-muted-foreground">Workspace: all · Adapter: all</span>
          <span className="ml-auto"></span>
          <button type="button" className="btn">
            <Icon n="loader" />
            Pause live
          </button>
        </div>
        <div aria-live="polite">
          {!mounted ? null : days.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <Icon n="activity" className="mx-auto size-8 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium">No events in this range</p>
              <p className="text-xs text-muted-foreground">Sync runs and resolved drift show up here.</p>
            </div>
          ) : (
            days.map((day) => (
              <div key={day.label}>
                <p className="lbl bg-muted/50 px-4 py-1.5">{day.label}</p>
                <ol className="divide-y">
                  {day.items.map((item) => {
                    const d = new Date(item.at);
                    const time = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
                    if (item.kind === 'drift' && item.ev) {
                      return (
                        <li key={item.key} className="ev">
                          <Icon n="check" className="mt-0.5 text-synced" />
                          <div className="min-w-0 flex-1">
                            <p>
                              Drift resolved <span className="mono">{item.ev.path}</span>
                            </p>
                            <p className="text-xs text-muted-foreground">
                              <Link href={`/workspaces/${encodeURIComponent(item.ev.workspaceId)}`} className="mono hover:underline">
                                <R>{item.ev.workspaceId}</R>
                              </Link>{' '}
                              · detected by {item.ev.detectedBy}
                            </p>
                          </div>
                          <time className="text-xs text-muted-foreground tabular-nums" dateTime={item.iso}>
                            {time}
                          </time>
                        </li>
                      );
                    }
                    const run = item.run!;
                    const state = run.result === 'running' ? 'running' : run.result === 'ok' ? 'ok' : 'error';
                    return (
                      <li key={item.key} className="ev">
                        {state === 'running' ? (
                          <Icon n="loader" className="mt-0.5 animate-spin text-running" />
                        ) : state === 'ok' ? (
                          <Icon n="check" className="mt-0.5 text-synced" />
                        ) : (
                          <Icon n="x" className="mt-0.5 text-error" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p>
                            {state === 'running' ? 'Sync running' : state === 'ok' ? 'Sync ok' : 'Sync failed'}{' '}
                            <Link href={`/workspaces/${encodeURIComponent(run.workspaceId)}`} className="mono hover:underline">
                              <R>{run.workspaceId}</R>
                            </Link>{' '}
                            <span className="tag">rules {run.rulesVersion}</span>
                          </p>
                          <p className="text-xs text-muted-foreground">
                            machine <R kind="machine">{run.machineId}</R> · {run.contentMode}
                            {run.files ? ` · ${run.files} files` : ''}
                          </p>
                        </div>
                        <time className="text-xs text-muted-foreground tabular-nums" dateTime={item.iso}>
                          {time}
                        </time>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))
          )}
        </div>
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">Events come from sync_runs and drift_events, newest first.</p>
      </section>
    </div>
  );
}
