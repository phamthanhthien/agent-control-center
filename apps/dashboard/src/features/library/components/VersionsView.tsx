import type { VersionsData } from '@acc/server-client/browser';
import { AppLink as Link } from '@/components/common/AppLink';
import { useAgoText } from '@/components/common/Ago';
import { Icon } from '@/components/common/Icon';
import { KpiNumber } from '@/components/common/KpiNumber';
import { R } from '@/components/common/Redact';
import { SoonButton } from '@/components/common/SoonButton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/DataTable';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { barPercent, cellBadge, nextMinor, versionsSummary } from '../lib/packages';

type Cell = VersionsData['matrix'][number]['cells'][number];

function MatrixCell({ cell, latest }: { cell: Cell; latest: string }) {
  const { t } = useI18n();
  const badge = cellBadge(cell, latest);
  if (badge === 'none') {
    return (
      <StatusBadge kind="disabled">
        <Icon n="minus" />
        {t('d.lib.ver.not_cloned')}
      </StatusBadge>
    );
  }
  return (
    <>
      <span className="mono text-xs">{cell.version}</span>{' '}
      {badge === 'error' ? (
        <StatusBadge kind="error" tip="st_error" className="ml-1">
          <Icon n="x" />
          {t('d.lib.ver.error')}
        </StatusBadge>
      ) : badge === 'drift' ? (
        <StatusBadge kind="drift" tip="st_drift" className="ml-1">
          <Icon n="alert" />
          {t('d.lib.ver.drift', { n: cell.drift })}
        </StatusBadge>
      ) : badge === 'behind' ? (
        <StatusBadge kind="drift" tip="st_drift" className="ml-1">
          <Icon n="alert" />
          {t('d.lib.ver.behind')}
        </StatusBadge>
      ) : (
        <StatusBadge kind="synced" tip="st_synced" className="ml-1">
          <Icon n="check" />
          {t('d.lib.ver.synced')}
        </StatusBadge>
      )}
    </>
  );
}

/** Library > Packages > Versions: releases of the rule set, what changed, and where each version is deployed. */
export function VersionsView({ data }: { data: VersionsData }) {
  const { t, rich } = useI18n();
  const ago = useAgoText();
  const nowMs = Date.now();
  const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
  const s = versionsSummary(data);
  return (
    <div data-page="versions" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('d.lib.ver.title')}</h1>
          <p className="text-[13px] text-muted-foreground">
            {rich('d.lib.ver.sub', { tag: <span className="mono">rules@x.y.z</span>, dir: <span className="mono">registry/</span> })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono hidden text-xs text-muted-foreground lg:inline">git tag rules@{nextMinor(data.latest)} &amp;&amp; acc sync --all</span>
          <SoonButton hint={t('d.lib.ver.new_release_hint')}>
            <Icon n="tag" />
            {t('d.lib.ver.new_release')}
            <Tag className="ml-1">{t('d.lib.ver.coming_later')}</Tag>
          </SoonButton>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label={t('d.lib.ver.summary')}>
        <Card size="flat" className="p-4">
          <p className="lbl">{t('d.lib.ver.latest')}</p>
          <p className="mono mt-1 text-2xl font-semibold">{data.latest}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {data.releasedAt === null ? '—' : t('d.lib.ver.released', { ago: ago(iso(data.releasedAt), nowMs) })}
          </p>
        </Card>
        <Card size="flat" className="p-4">
          <p className="lbl">{t('d.lib.ver.ws_on_latest')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            <KpiNumber value={s.onLatest} />
            <span className="text-base font-normal text-muted-foreground"> / {s.total}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{t('d.lib.ver.not_on', { n: s.behindWs, version: data.latest })}</p>
        </Card>
        <Card size="flat" className="p-4">
          <p className="lbl">{t('d.lib.ver.machines_on_latest')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            <KpiNumber value={s.machinesOn} />
            <span className="text-base font-normal text-muted-foreground"> / {data.machines.length}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{t('d.lib.ver.not_on', { n: s.behindMachines, version: data.latest })}</p>
        </Card>
        <Card size="flat" className="p-4">
          <p className="lbl">{t('d.lib.ver.counts')}</p>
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
              {t('d.lib.ver.changelog')}
            </h2>
            <span className="text-xs text-muted-foreground">{t('d.lib.ver.newest_first')}</span>
          </div>
          <ol className="divide-y">
            {data.releases.map((release) => (
              <li key={release.tag} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="mono text-[15px]">{release.tag}</b>
                  {release.latest ? (
                    <StatusBadge kind="synced">
                      <Icon n="check" />
                      {t('d.lib.ver.latest_badge')}
                    </StatusBadge>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {ago(iso(release.at), nowMs)} · <span className="mono">{release.hash}</span>
                  </span>
                </div>
                <ul className="space-y-1 text-[13px]">
                  {release.items.map((item, i) => (
                    <li key={i} className="flex gap-2">
                      <Tag className={item.kind === 'added' ? 'text-diff-add' : item.kind === 'removed' ? 'text-diff-del' : undefined}>
                        {t(`d.lib.ver.kind.${item.kind}` as const)}
                      </Tag>
                      {item.text}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
            {data.releases.length === 0 ? (
              <li className="px-4 py-3 text-[13px] text-muted-foreground">{rich('d.lib.ver.no_tags', { tag: <span className="mono">rules@x.y.z</span> })}</li>
            ) : null}
          </ol>
        </Card>

        <div className="space-y-4">
          <Card size="flat" render={<section />} aria-labelledby="h-dist">
            <div className="border-b px-4 py-3">
              <h2 id="h-dist" className="text-[15px] font-semibold">
                {t('d.lib.ver.who')}
              </h2>
            </div>
            <ul className="space-y-3 p-4 text-[13px]">
              {data.distribution.map((d) => (
                <li key={d.version}>
                  <div className="flex items-center justify-between">
                    <span className="mono">{d.version}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {t(d.machines === 1 ? 'd.lib.ver.dist_one' : 'd.lib.ver.dist', { w: d.workspaces, m: d.machines })}
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-muted">
                    <i
                      className={`block h-2 rounded-full ${d.version === data.latest ? 'bg-synced' : 'bg-drift'}`}
                      style={{ width: `${barPercent(d.workspaces, s.maxWs)}%` }}
                    />
                  </div>
                </li>
              ))}
              {data.distribution.length === 0 ? <li className="text-xs text-muted-foreground">{t('d.lib.ver.no_runs')}</li> : null}
            </ul>
          </Card>

          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-mx">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h2 id="h-mx" className="text-[15px] font-semibold">
                {t('d.lib.ver.matrix')}
              </h2>
              <Link href="/settings/machines" className="text-xs text-primary hover:underline">
                {t('d.lib.ver.machines_link')}
              </Link>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('d.lib.ver.col_ws')}</TableHead>
                  {data.machines.map((machine) => (
                    <TableHead key={machine}>
                      <R kind="machine">{machine}</R>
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
                    {row.cells.map((cell, i) => (
                      <TableCell key={i}>
                        <MatrixCell cell={cell} latest={data.latest} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
                {data.matrix.length === 0 ? (
                  <TableRow>
                    <TableCell className="text-xs text-muted-foreground">{t('d.lib.ver.no_ws')}</TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
            <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">{t('d.lib.ver.behind_note', { version: data.latest })}</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
