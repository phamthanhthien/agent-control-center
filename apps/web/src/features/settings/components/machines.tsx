'use client';

import Link from 'next/link';
import { Tag } from '@acc/ui/components/tag';
import { Card } from '@acc/ui/components/card';
import { Icon } from '@/components/common/icon';
import { SoonButton } from '@/components/common/soon-button';
import { R } from '@/components/common/redact';
import { StatusBadge } from '@/components/common/status-badge';
import type { MonitorData, RepoStatus } from '@/lib/server/monitor';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { Ago, Stamp } from '@/components/common/repo-common';

const num = (v: string | null) => (v ?? '').split('.').map((x) => Number.parseInt(x, 10) || 0);
const behind = (v: string | null, latest: string | null) => {
  if (!v || !latest) return false;
  const a = num(v);
  const b = num(latest);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
};

const ICON = { drift: 'alert', synced: 'check', running: 'loader', error: 'x', disabled: 'minus' } as const;

function Chip({ kind, label }: { kind: keyof typeof ICON; label: string }) {
  return (
    <StatusBadge kind={kind}>
      <Icon n={ICON[kind]} className={kind === 'running' ? 'animate-spin' : ''} />
      {label}
    </StatusBadge>
  );
}

export function MachinesView({ data }: { data: MonitorData }) {
  const { machines, runs, repos, drift, nowMs, rulesVersion } = data;
  const rows = machines.flatMap((mc) =>
    repos.flatMap((repo) => {
      const run = runs.find((r) => r.machineId === mc.id && r.workspaceId === repo.id);
      if (!run) return [];
      const d = drift.filter((x) => x.machineId === mc.id && x.workspaceId === repo.id && !x.resolvedAt).length;
      let status: RepoStatus | 'behind' = mc.current ? repo.status : run.result === 'running' ? 'running' : run.result === 'ok' ? 'synced' : 'error';
      if (!mc.current && d > 0) status = 'drift';
      if (behind(run.rulesVersion, rulesVersion)) status = 'behind';
      return [{ mc, repo, run, d, status }];
    })
  );
  return (
    <div data-page="machines" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Machines</h1>
          <p className="text-[13px] text-muted-foreground">
            {machines.length} {machines.length === 1 ? 'machine shares' : 'machines share'} this registry. Read-only list.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono hidden text-xs text-muted-foreground lg:inline">acc init</span>
          <SoonButton hint="Machines are detected automatically when you run acc init on them. There is no manual add.">
            <Icon n="plus" />
            Add machine
            <Tag className="ml-1">Not available</Tag>
          </SoonButton>
        </div>
      </div>

      <div className="flex items-center gap-3 rounded-lg border bg-muted/50 px-4 py-3 text-[13px]">
        <Icon n="info" className="text-primary" />
        <p className="flex-1">
          Machines are detected automatically at <span className="mono">acc init</span> (hostname, OS, machine id). To add another machine, install ACC and run{' '}
          <span className="mono">acc init</span> there.
        </p>
      </div>

      {machines.length === 0 ? (
        <Card size="flat" className="px-4 py-12 text-center">
          <Icon n="laptop" className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">No machines yet</p>
          <p className="text-xs text-muted-foreground">
            Run <span className="mono">acc init</span> on a machine to register it.
          </p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {machines.map((mc) => {
            const run = runs.find((r) => r.machineId === mc.id);
            const od = drift.filter((d) => d.machineId === mc.id && !d.resolvedAt).length;
            const isBehind = behind(run?.rulesVersion ?? null, rulesVersion);
            return (
              <Card size="flat" render={<article />} key={mc.id} aria-labelledby={`m-${mc.id}`}>
                <div className="flex items-center gap-2 border-b px-4 py-3">
                  <Icon n={mc.current ? 'laptop' : 'monitor'} className="size-5" />
                  <h2 id={`m-${mc.id}`} className="mono text-[15px] font-semibold">
                    <R kind="machine">{mc.id}</R>
                  </h2>
                  {mc.current ? <Tag>this machine</Tag> : null}
                  {mc.current ? (
                    <StatusBadge kind="synced" className="ml-auto">
                      <Icon n="check" />
                      Online
                    </StatusBadge>
                  ) : isBehind ? (
                    <StatusBadge kind="drift" className="ml-auto">
                      <Icon n="alert" />
                      Behind {rulesVersion}
                    </StatusBadge>
                  ) : null}
                </div>
                <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 px-4 py-3 text-[13px]">
                  <dt className="text-muted-foreground">Operating system</dt>
                  <dd>{mc.os ?? '—'}</dd>
                  <dt className="text-muted-foreground">Machine id</dt>
                  <dd className="mono">
                    <R kind="machine">{mc.id}</R>
                  </dd>
                  <dt className="text-muted-foreground">acc / Node</dt>
                  <dd className="mono">
                    {mc.acc ?? '—'} · {mc.node ?? '—'}
                  </dd>
                  <dt className="text-muted-foreground">Rules</dt>
                  <dd className="mono">
                    {run?.rulesVersion ?? '—'}
                    {run && !isBehind && run.rulesVersion === rulesVersion ? <span className="font-sans text-xs text-synced"> (latest)</span> : null}
                  </dd>
                  <dt className="text-muted-foreground">Detected on</dt>
                  <dd>
                    <Stamp iso={mc.firstSeen} />
                  </dd>
                  <dt className="text-muted-foreground">{mc.current ? 'Last sync' : 'Last seen'}</dt>
                  <dd>
                    <Ago iso={mc.lastSeen} nowMs={nowMs} />
                  </dd>
                  <dt className="text-muted-foreground">Open drift</dt>
                  <dd>
                    {od > 0 ? (
                      <StatusBadge kind="drift">
                        <Icon n="alert" />
                        {od} {od === 1 ? 'file' : 'files'}
                      </StatusBadge>
                    ) : (
                      <StatusBadge kind="synced">
                        <Icon n="check" />
                        None
                      </StatusBadge>
                    )}
                  </dd>
                </dl>
              </Card>
            );
          })}
        </div>
      )}

      <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-ws">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 id="h-ws" className="text-[15px] font-semibold">
            Workspaces per machine
          </h2>
          <Link href="/workspaces" className="text-xs text-primary hover:underline">
            Workspaces
          </Link>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Machine</TableHead>
              <TableHead>Workspace</TableHead>
              <TableHead>Path</TableHead>
              <TableHead>Rules</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last sync</TableHead>
              <TableHead className="text-right">Drift</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ mc, repo, run, d, status }) => (
              <TableRow key={`${mc.id}/${repo.id}`} className="hover:bg-accent/50">
                <TableCell className="mono">
                  <R kind="machine">{mc.id}</R>
                </TableCell>
                <TableCell className="mono">
                  <Link href={`/workspaces/${encodeURIComponent(repo.id)}`} className="hover:underline">
                    <R>{repo.id}</R>
                  </Link>
                </TableCell>
                <TableCell className={`mono text-xs ${mc.current && repo.pathMissing ? 'text-error' : 'text-muted-foreground'}`}>
                  {mc.current ? repo.pathMissing ? 'path not found' : <R>{repo.displayPath}</R> : '—'}
                </TableCell>
                <TableCell className="mono">{run.rulesVersion}</TableCell>
                <TableCell>
                  {status === 'behind' ? (
                    <Chip kind="drift" label={`Behind ${rulesVersion}`} />
                  ) : status === 'drift' ? (
                    <Chip kind="drift" label="Drift" />
                  ) : status === 'synced' ? (
                    <Chip kind="synced" label="Synced" />
                  ) : status === 'running' ? (
                    <Chip kind="running" label="Syncing" />
                  ) : status === 'error' ? (
                    <Chip kind="error" label="Error" />
                  ) : (
                    <Chip kind="disabled" label="Disabled" />
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  <Ago iso={run.startedAt} nowMs={nowMs} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{status === 'error' && mc.current && repo.pathMissing ? '—' : d}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            No sync runs recorded yet. Run <span className="mono">acc sync</span> in a repo.
          </p>
        ) : null}
        <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          Syncs run on the machine itself (<span className="mono">acc sync</span>). The dashboard shows what each machine last reported; it cannot reach a
          machine that is offline.
        </p>
      </Card>
    </div>
  );
}
