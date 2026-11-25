'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Icon, type IconName } from '@/components/acc/icon';
import { R } from '@/components/acc/redact';
import type { StepStatus, WorkflowData, WorkflowStep } from '@/lib/data/integrations';

const ST: Record<StepStatus, [string, IconName, string]> = {
  done: ['synced', 'check', 'Done'],
  running: ['running', 'loader', 'Running'],
  waiting: ['disabled', 'clock', 'Waiting'],
  failed: ['error', 'x', 'Failed'],
  skipped: ['disabled', 'minus', 'Skipped'],
};

function StatusChip({ s }: { s: StepStatus }) {
  const [cls, icon, label] = ST[s];
  return (
    <span className={`chip st-${cls}`}>
      <Icon n={icon} className={s === 'running' ? 'pulse' : ''} />
      {label}
    </span>
  );
}

function Lines({ items }: { items: string[] }) {
  if (items.length === 0) return <p className="text-xs text-muted-foreground">None</p>;
  return (
    <ul className="space-y-1">
      {items.map((item) => (
        <li key={item} className="mono flex items-center gap-1.5 text-xs">
          {item.includes('/') || item.includes('PR #') ? <Icon n="file" className="text-muted-foreground" /> : null}
          <span className="truncate">{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Detail({ step }: { step: WorkflowStep }) {
  return (
    <>
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 id="h-det" className="text-[15px] font-semibold">
          Step: <span className="mono">{step.cmd}</span>
        </h2>
        <StatusChip s={step.s} />
      </div>
      <div className="space-y-4 p-4 text-[13px]">
        <div className="flex items-center gap-2">
          <span>—</span>
          <span className="mono ml-auto text-xs text-muted-foreground">—</span>
        </div>
        <div>
          <p className="lbl mb-1.5">Inputs</p>
          <Lines items={step.inp} />
        </div>
        <div>
          <p className="lbl mb-1.5">Outputs</p>
          <Lines items={step.out} />
        </div>
        <div>
          <p className="lbl mb-1.5">Artifacts</p>
          {step.art.length ? (
            <ul className="space-y-1">
              {step.art.map((art) => (
                <li key={art}>
                  <span className="mono inline-flex items-center gap-1.5 text-xs text-primary">
                    {art}
                    <Icon n="ext" />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">None</p>
          )}
        </div>
        <div>
          <p className="lbl mb-1.5">Rules used</p>
          <div className="flex flex-wrap gap-1">
            <span className="text-xs text-muted-foreground">None</span>
          </div>
        </div>
        <div>
          <p className="lbl mb-1.5">Skills used</p>
          <div className="flex flex-wrap gap-1">
            <span className="text-xs text-muted-foreground">None</span>
          </div>
        </div>
        <div className="rounded-md border p-3">
          <p className="lbl mb-1.5 flex items-center gap-1.5">
            <Icon n="user" />
            Human approval gate
          </p>
          <p>None</p>
          {step.s === 'running' || step.s === 'waiting' ? (
            <>
              <div className="mt-3 flex gap-2">
                <button type="button" className="btn btn-p" disabled style={{ opacity: 0.6 }}>
                  Approve
                </button>
                <button type="button" className="btn" disabled style={{ opacity: 0.6 }}>
                  Request changes
                </button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">Actions are disabled in this example UI (later phase).</p>
            </>
          ) : null}
        </div>
      </div>
    </>
  );
}

const FILTERS: [string, string][] = [
  ['', 'All'],
  ['running', 'Running'],
  ['waiting', 'Waiting'],
  ['failed', 'Failed'],
  ['done', 'Done'],
];

export function WorkflowView({ data }: { data: WorkflowData }) {
  const router = useRouter();
  const [sel, setSel] = useState(data.selected);
  const [q, setQ] = useState('');
  const [agent, setAgent] = useState('');
  const [fs, setFs] = useState('');
  const step = data.steps.find((item) => item.id === sel) ?? data.steps[0];
  const rows = data.runs.filter((run) => (!fs || run.s === fs) && !agent && run.f.includes(q.toLowerCase()));
  const repoHref = data.workspace ? `/workspaces/${encodeURIComponent(data.workspace)}` : '/workspaces';
  return (
    <div data-page="workflow" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Multi-agent workflow</h1>
          <p className="text-[13px] text-muted-foreground">
            {data.workspace ? (
              <>
                Spec Kit run for{' '}
                <Link href={repoHref} className="mono hover:underline">
                  <R>{data.workspace}</R>
                </Link>
                {data.feature ? (
                  <>
                    {' '}
                    · feature <span className="mono">{data.feature}</span> · started {data.started}
                  </>
                ) : (
                  ' · no specs/* folder yet'
                )}
              </>
            ) : (
              'No workspace registered yet. Run acc sync in a repo.'
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono hidden text-xs text-muted-foreground lg:inline">
            <R>{`acc workflow status ${data.workspace ?? ''}`}</R>
          </span>
          <button type="button" className="btn" onClick={() => router.refresh()}>
            <Icon n="refresh" />
            Refresh
          </button>
          <button type="button" className="btn btn-p" disabled style={{ opacity: 0.6 }}>
            <Icon n="plus" />
            New run (later phase)
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" aria-label="Status legend">
        <span>Status:</span>
        {(['done', 'running', 'waiting', 'failed', 'skipped'] as const).map((s) => (
          <StatusChip key={s} s={s} />
        ))}
      </div>

      <section className="card p-4" aria-labelledby="h-pipe">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="h-pipe" className="text-[15px] font-semibold">
            Pipeline
          </h2>
          <span className="text-xs text-muted-foreground">Select a step to see details</span>
        </div>
        <ol className="flex items-stretch gap-1 overflow-x-auto pb-2">
          {data.steps.map((p, i) => (
            <li key={p.id} className="flex items-center gap-1">
              <button
                type="button"
                className={`step ${p.s === 'running' ? 'running' : ''} flex h-full w-44 flex-col gap-2 rounded-lg border bg-card p-3 text-left hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none`}
                aria-pressed={p.id === sel}
                onClick={() => setSel(p.id)}
              >
                <span className="flex items-center justify-between">
                  <span className="mono text-[11px] text-muted-foreground">{i + 1}/7</span>
                  <StatusChip s={p.s} />
                </span>
                <b className="text-[13px]">{p.id === 'review' ? 'review / PR' : p.id}</b>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">—</span>
                <span className="mono flex items-center gap-1 text-xs text-muted-foreground">
                  <Icon n="clock" />—
                </span>
                <span className="mono truncate text-[11px] text-muted-foreground" title={p.art.join(', ') || 'no artifacts'}>
                  {p.art[0] ? p.art[0].split('/').pop() : 'no artifact'}
                  {p.art.length > 1 ? ` +${p.art.length - 1}` : ''}
                </span>
              </button>
              {i < data.steps.length - 1 ? <Icon n="chev" className="text-muted-foreground" /> : null}
            </li>
          ))}
        </ol>
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="card xl:order-2 xl:col-span-1" aria-labelledby="h-det" aria-live="polite">
          {step ? <Detail step={step} /> : null}
        </section>

        <section className="card overflow-hidden xl:order-1 xl:col-span-2" aria-labelledby="h-runs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <h2 id="h-runs" className="text-[15px] font-semibold">
              Workflow runs for{' '}
              <Link href={repoHref} className="mono hover:underline">
                <R>{data.workspace ?? '—'}</R>
              </Link>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="inp w-44"
                type="search"
                placeholder="Filter by feature…"
                aria-label="Filter by feature"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <label className="sr-only" htmlFor="fa">
                Agent
              </label>
              <select id="fa" className="inp" value={agent} onChange={(e) => setAgent(e.target.value)}>
                <option value="">All agents</option>
                <option>Cursor</option>
                <option>Kiro</option>
                <option>Claude Code</option>
                <option>Codex</option>
              </select>
              <div className="flex gap-1" role="group" aria-label="Status filter">
                {FILTERS.map(([value, label]) => (
                  <button
                    key={label}
                    type="button"
                    className={`btn ${fs === value ? 'btn-p' : ''}`.trim()}
                    aria-pressed={fs === value}
                    onClick={() => setFs(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Status</th>
                  <th className="th">Feature</th>
                  <th className="th">Started</th>
                  <th className="th">Current step</th>
                  <th className="th">Agents</th>
                  <th className="th">Artifacts</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((run) => (
                  <tr key={run.f} className="hover:bg-accent/50">
                    <td className="td">
                      <StatusChip s={run.s} />
                    </td>
                    <td className="td mono text-xs">{run.f}</td>
                    <td className="td text-muted-foreground">{run.t}</td>
                    <td className="td mono text-xs">{run.step}</td>
                    <td className="td text-muted-foreground">—</td>
                    <td className="td mono text-xs">{run.art}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 0 ? <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No runs match these filters.</div> : null}
          <div className="border-t px-4 py-2 text-xs text-muted-foreground">
            Runs are read from <span className="mono">specs/*</span> on disk. Agent session metadata is not recorded yet.
          </div>
        </section>
      </div>
    </div>
  );
}
