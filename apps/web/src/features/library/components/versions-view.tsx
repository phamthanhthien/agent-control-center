'use client';

import Link from 'next/link';
import { Tag } from '@acc/ui/components/tag';
import { Card } from '@acc/ui/components/card';
import { SoonButton } from '@/components/common/soon-button';
import { Icon } from '@/components/common/icon';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { StatusBadge } from '@/components/common/status-badge';
import { R } from '@/components/common/redact';
import { KpiNumber } from '@/components/common/kpi-number';
import type { MatrixCell, VersionsData } from '@/features/library/server/registry';

function Cell({ c, latest }: { c: MatrixCell; latest: string }) {
  if (c.state === 'none')
    return (
      <StatusBadge kind="disabled">
        <Icon n="minus" />
        Not cloned
      </StatusBadge>
    );
  const behind = c.version !== latest;
  return (
    <>
      <span className="mono text-xs">{c.version}</span>{' '}
      {c.state === 'error' ? (
        <StatusBadge kind="error" tip="st_error" className="ml-1">
          <Icon n="x" />
          Error
        </StatusBadge>
      ) : c.state === 'drift' ? (
        <StatusBadge kind="drift" tip="st_drift" className="ml-1">
          <Icon n="alert" />
          Drift {c.drift}
        </StatusBadge>
      ) : behind ? (
        <StatusBadge kind="drift" tip="st_drift" className="ml-1">
          <Icon n="alert" />
          Behind
        </StatusBadge>
      ) : (
        <StatusBadge kind="synced" tip="st_synced" className="ml-1">
          <Icon n="check" />
          Synced
        </StatusBadge>
      )}
    </>
  );
}

export function VersionsView({ data }: { data: VersionsData }) {
  const total = data.workspaces.length;
  const onLatest = data.workspaces.filter((w) => w.version === data.latest).length;
  const mOn = data.distribution.find((d) => d.version === data.latest)?.machines ?? 0;
  const behindWs = total - onLatest;
  const maxWs = Math.max(1, total);
  return (
    <div data-page="versions" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Versions</h1>
          <p className="text-[13px] text-muted-foreground">
            Releases of the rule set (<span className="mono">rules@x.y.z</span>), what changed, and where each version is deployed. Releases are git tags in{' '}
            <span className="mono">registry/</span>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono hidden text-xs text-muted-foreground lg:inline">git tag rules@{nextMinor(data.latest)} &amp;&amp; acc sync --all</span>
          <SoonButton hint="Coming later: cut a release from the UI. Tag it in git for now.">
            <Icon n="tag" />
            New release<Tag className="ml-1">Coming later</Tag>
          </SoonButton>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Summary">
        <Card size="flat" className="p-4">
          <p className="lbl">Latest</p>
          <p className="mono mt-1 text-2xl font-semibold">{data.latest}</p>
          <p className="mt-1 text-xs text-muted-foreground">{data.releasedAgo ? `released ${data.releasedAgo}` : '—'}</p>
        </Card>
        <Card size="flat" className="p-4">
          <p className="lbl">Workspaces on latest</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            <KpiNumber value={onLatest} />
            <span className="text-base font-normal text-muted-foreground"> / {total}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {behindWs} not on {data.latest}
          </p>
        </Card>
        <Card size="flat" className="p-4">
          <p className="lbl">Machines on latest</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            <KpiNumber value={mOn} />
            <span className="text-base font-normal text-muted-foreground"> / {data.machines.length}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {data.machines.length - mOn} not on {data.latest}
          </p>
        </Card>
        <Card size="flat" className="p-4">
          <p className="lbl">Rules, skills, prompts</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {data.counts.rules} · {data.counts.skills} · {data.counts.prompts}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">—</p>
        </Card>
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card size="flat" render={<section />} aria-labelledby="h-log">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-log" className="text-[15px] font-semibold">
              Changelog
            </h2>
            <span className="text-xs text-muted-foreground">Newest first</span>
          </div>
          <ol className="divide-y">
            {data.releases.map((r) => (
              <li key={r.tag} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="mono text-[15px]">{r.tag}</b>
                  {r.latest ? (
                    <StatusBadge kind="synced">
                      <Icon n="check" />
                      Latest
                    </StatusBadge>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {r.ago} · <span className="mono">{r.hash}</span>
                  </span>
                </div>
                <ul className="space-y-1 text-[13px]">
                  {r.items.map((it, i) => (
                    <li key={i} className="flex gap-2">
                      <Tag className={it.kind === 'added' ? 'text-diff-add' : it.kind === 'removed' ? 'text-diff-del' : undefined}>{it.kind}</Tag>
                      {it.text}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
            {data.releases.length === 0 ? (
              <li className="px-4 py-3 text-[13px] text-muted-foreground">
                No <span className="mono">rules@x.y.z</span> git tags yet. Tag a release in git and it shows up here.
              </li>
            ) : null}
          </ol>
        </Card>

        <div className="space-y-4">
          <Card size="flat" render={<section />} aria-labelledby="h-dist">
            <div className="border-b px-4 py-3">
              <h2 id="h-dist" className="text-[15px] font-semibold">
                Who is on which version
              </h2>
            </div>
            <ul className="space-y-3 p-4 text-[13px]">
              {data.distribution.map((d) => (
                <li key={d.version}>
                  <div className="flex items-center justify-between">
                    <span className="mono">{d.version}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {d.workspaces} workspaces · {d.machines} machine{d.machines === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-muted">
                    <i
                      className={`block h-2 rounded-full ${d.version === data.latest ? 'bg-synced' : 'bg-drift'}`}
                      style={{ width: `${Math.round((d.workspaces / maxWs) * 100)}%` }}
                    />
                  </div>
                </li>
              ))}
              {data.distribution.length === 0 ? <li className="text-xs text-muted-foreground">No sync runs recorded yet.</li> : null}
            </ul>
          </Card>

          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-mx">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h2 id="h-mx" className="text-[15px] font-semibold">
                Workspace × machine
              </h2>
              <Link href="/settings/machines" className="text-xs text-primary hover:underline">
                Machines
              </Link>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Workspace</TableHead>
                  {data.machines.map((m) => (
                    <TableHead key={m}>
                      <R kind="machine">{m}</R>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.matrix.map((row) => (
                  <TableRow key={row.id} className="hover:bg-accent/50">
                    <TableCell className="mono">
                      <Link href={`/workspaces/${row.id}`} className="hover:underline">
                        <R kind="repo">{row.id}</R>
                      </Link>
                    </TableCell>
                    {row.cells.map((c, i) => (
                      <TableCell key={i}>
                        <Cell c={c} latest={data.latest} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
                {data.matrix.length === 0 ? (
                  <TableRow>
                    <TableCell className="text-xs text-muted-foreground">No workspaces registered yet.</TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
            <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
              &quot;Behind&quot; means rules version below the latest release. It uses the drift color and the label &quot;Behind {data.latest}&quot;.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Next minor release for the CLI hint (mockup shows rules@1.4.0 after 1.3.0). */
function nextMinor(version: string) {
  const [major, minor] = version.split('.').map((part) => Number.parseInt(part, 10));
  return Number.isFinite(major) && Number.isFinite(minor) ? `${major}.${(minor as number) + 1}.0` : 'x.y.z';
}
