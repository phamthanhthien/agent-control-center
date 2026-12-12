import { AppLink as Link } from '@/components/common/AppLink';
import { useAppRouter as useRouter } from '@/hooks/useAppRouter';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormSelect } from '@/components/common/FormSelect';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Icon } from '@/components/common/Icon';
import { SoonButton } from '@/components/common/SoonButton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Tag } from '@/components/ui/tag';
import { Card } from '@/components/ui/card';
import { Confirm } from '@/components/common/Confirm';
import { EmptyState } from '@/components/common/EmptyState';
import { HintLine, L } from '@/hooks/useT';
import { R } from '@/components/common/Redact';
import { useHash } from '@/components/layout/Shell';
import { restoreWorkspace, syncWorkspace } from '@/features/workspaces/lib/actions';
import { M } from '@/lib/i18n/repo';
import type { MonitorData, MRepo } from '@/features/workspaces/lib/monitor';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/DataTable';
import { Segmented } from '@/components/common/Segmented';
import { AddWorkspaceDialog, useAdd } from '@/features/workspaces/components/AddWorkspace';
import { MergeWorkspaceDialog, useMerge } from '@/features/workspaces/components/MergeWorkspaceDialog';
import { deleteWorkspaceAction, setWorkspaceEnabledAction } from '@/features/workspaces/lib/actions';
import { useEnabledAgents } from '@/components/layout/EnabledAgents';
import { ProjectOnlyBadge } from './ProjectOnly';
import { ADAPTERS, ADAPTER_BADGE, Ago, StatusChip, MODE_TIP, adapterInfo, deliveryLabel, modeLabel, useM } from '@/components/common/RepoCommon';

const RANK = { drift: 0, error: 1, running: 2, synced: 3, disabled: 4 } as const;

/** What the page needs from the monitor read. Everything else (files, rules, runs, machines) stays on the server. */
export type WorkspacesViewData = Pick<MonitorData, 'nowMs' | 'rulesVersion' | 'repos' | 'drift'>;

export function WorkspacesView({ data }: { data: WorkspacesViewData }) {
  const hash = useHash();
  const tab = hash === '#drift' ? 'drift' : 'repos';
  const open = data.drift.filter((d) => !d.resolvedAt);
  const t = useAdd();
  // The Add workspace dialog opens from the button, the empty state, or a link to /workspaces#add (onboarding).
  const [clicked, setClicked] = useState(false);
  const adding = clicked || hash === '#add';
  const setAddOpen = (next: boolean) => {
    setClicked(next);
    if (!next && location.hash === '#add') {
      history.replaceState(null, '', location.pathname + location.search);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
  };
  const go = (p: 'repos' | 'drift', focus: boolean) => {
    history.replaceState(null, '', p === 'drift' ? '#drift' : location.pathname + location.search);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    if (focus) requestAnimationFrame(() => document.getElementById(`tab-${p}`)?.focus());
  };
  const onKey = (e: React.KeyboardEvent) => {
    const order = ['repos', 'drift'] as const;
    const i = order.indexOf(tab);
    const n = e.key === 'ArrowRight' ? (i + 1) % 2 : e.key === 'ArrowLeft' ? (i + 1) % 2 : e.key === 'Home' ? 0 : e.key === 'End' ? 1 : -1;
    if (n < 0) return;
    e.preventDefault();
    go(order[n]!, true);
  };
  return (
    <div data-page="workspaces" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <L t={M['ws.h1']!} as="h1" className="text-xl font-semibold" />
          <p className="text-[13px] text-muted-foreground">
            <L t={M['ws.sub']!} /> <span className="mono text-xs">sync_runs · generated_files · drift_events</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="default" onClick={() => setAddOpen(true)}>
            <Icon n="plus" />
            {t('add.btn')}
          </Button>
          <div id="tabs" onKeyDown={onKey}>
            <Segmented
              role="tablist"
              aria-label="Workspaces views"
              value={tab}
              onValueChange={(next) => go(next as 'repos' | 'drift', false)}
              options={[
                {
                  value: 'repos',
                  id: 'tab-repos',
                  label: (
                    <>
                      <L t={M['ws.tab.repos']!} /> <span className="text-muted-foreground tabular-nums">{data.repos.length}</span>
                    </>
                  ),
                },
                {
                  value: 'drift',
                  id: 'tab-drift',
                  label: (
                    <>
                      <L t={M['ws.drift']!} />{' '}
                      <StatusBadge kind="drift" className="ml-1 py-0">
                        {open.length}
                      </StatusBadge>
                    </>
                  ),
                },
              ]}
            />
          </div>
        </div>
      </div>
      <section id="p-repos" role="tabpanel" className={`space-y-4 ${tab === 'repos' ? '' : 'hidden'}`} aria-labelledby="tab-repos" tabIndex={0}>
        <ReposPanel data={data} onAdd={() => setAddOpen(true)} />
        <L t={M['ws.foot']!} as="p" className="text-xs text-muted-foreground" />
      </section>
      <section id="p-drift" role="tabpanel" className={tab === 'drift' ? '' : 'hidden'} aria-labelledby="tab-drift" tabIndex={0}>
        <DriftPanel data={data} />
      </section>
      <AddWorkspaceDialog open={adding} onOpenChange={setAddOpen} />
    </div>
  );
}

function AdapterIcons({ r }: { r: MRepo }) {
  const m = useM();
  // Only the adapters that are switched on get an icon; one that is off is not drawn, not even greyed out.
  const enabled = useEnabledAgents();
  const shown = ADAPTERS.filter((a) => enabled.hasTarget(a.id));
  const on = shown.filter((a) => r.adapters.includes(a.id));
  const off = shown.filter((a) => !r.adapters.includes(a.id));
  const names = (list: readonly { name: string }[]) => (list.length ? list.map((a) => a.name).join(', ') : m('ws.none'));
  const tip = `${m('ws.on')}: ${names(on)}. ${m('ws.off')}: ${names(off)}.`;
  return (
    <Tip raw={tip} className="inline-flex items-center gap-1.5">
      <span className="inline-flex items-center gap-1" aria-hidden="true">
        {shown.map((a) => (
          <span
            key={a.id}
            className={`grid size-5 place-items-center rounded-md text-[10px] font-semibold ${r.adapters.includes(a.id) ? ADAPTER_BADGE[a.chart] : 'border border-dashed text-muted-foreground/50'}`}
          >
            {a.letter}
          </span>
        ))}
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">
        <b className="font-medium text-foreground">{on.length}</b>/{shown.length}
        <span className="sr-only"> {tip}</span>
      </span>
    </Tip>
  );
}

function ReposPanel({ data, onAdd }: { data: WorkspacesViewData; onAdd: () => void }) {
  const m = useM();
  const t = useAdd();
  const tm = useMerge();
  const router = useRouter();
  // The workspace whose Merge into… dialog is open.
  const [merging, setMerging] = useState<{ id: string; open: boolean } | null>(null);
  const [q, setQ] = useState('');
  const [f, setF] = useState<'all' | 'drift' | 'synced' | 'disabled'>('all');
  const [ad, setAd] = useState('all');
  const enabledAdapters = useEnabledAgents();
  const adapterOptions = ADAPTERS.filter((a) => enabledAdapters.hasTarget(a.id) || a.id === ad).map((a) => ({ value: a.id, label: a.name }));
  const [sort, setSort] = useState<'drift' | 'name' | 'sync'>('drift');
  const age = (r: MRepo) => (r.lastSyncAt ? data.nowMs - new Date(r.lastSyncAt).getTime() : 1e15);
  const list = useMemo(() => {
    const match = (r: MRepo) => {
      if (f !== 'all' && r.status !== f) return false;
      if (ad !== 'all' && !r.adapters.includes(ad)) return false;
      return !q || `${r.id} ${r.displayPath} ${r.lastMachine ?? ''}`.toLowerCase().includes(q);
    };
    return data.repos.filter(match).sort((a, b) => {
      if (sort === 'name') return a.id < b.id ? -1 : 1;
      if (sort === 'sync') return age(a) - age(b) || (a.id < b.id ? -1 : 1);
      return RANK[a.status] - RANK[b.status] || b.drift - a.drift || (a.id < b.id ? -1 : 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, q, f, ad, sort]);
  const chips = [
    ['all', data.repos.length],
    ['drift', data.repos.filter((r) => r.status === 'drift').length],
    ['synced', data.repos.filter((r) => r.status === 'synced').length],
    ['disabled', data.repos.filter((r) => r.status === 'disabled').length],
  ] as const;
  return (
    <Card size="flat" className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
        <div>
          <L t={M['ws.all']!} as="h2" className="text-[15px] font-semibold" />
          <HintLine t={M['hint.ws.all']!} />
        </div>
        <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
          {m('ws.count', { n: list.length, m: data.repos.length })}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-4 py-2.5">
        <Label className="sr-only" htmlFor="q">
          {m('ws.search')}
        </Label>
        <Input
          id="q"
          type="search"
          className="w-64"
          placeholder={m('ws.search.ph')}
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value.trim().toLowerCase())}
        />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Status filter">
          {chips.map(([k, n]) => (
            <Button
              key={k}
              type="button"
              variant="secondary"
              className="aria-pressed:border-transparent aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              aria-pressed={f === k}
              onClick={() => setF(k)}
            >
              {m(`ws.f.${k}`)} <span className="tabular-nums opacity-70">{n}</span>
            </Button>
          ))}
        </div>
        <Label className="sr-only" htmlFor="fad">
          {m('ws.adapter')}
        </Label>
        <FormSelect id="fad" value={ad} onValueChange={setAd} options={[{ value: 'all', label: m('ws.ad.all') }, ...adapterOptions]} />
        <span className="ml-auto"></span>
        <Label className="text-xs text-muted-foreground" htmlFor="sort">
          {m('ws.sort')}
        </Label>
        <FormSelect
          id="sort"
          value={sort}
          onValueChange={(v) => setSort(v as typeof sort)}
          options={[
            { value: 'drift', label: m('ws.sort.drift') },
            { value: 'name', label: m('ws.sort.name') },
            { value: 'sync', label: m('ws.sort.sync') },
          ]}
        />
      </div>
      <div className={list.length ? '' : 'hidden'}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{m('ws.c.status')}</TableHead>
              <TableHead>{m('ws.c.repo')}</TableHead>
              <TableHead>
                <span>{m('ws.c.adapters')}</span>
                <Tip k="adapters_count" />
              </TableHead>
              <TableHead>
                <span>{m('ws.c.content')}</span>
                <Tip k="content" />
              </TableHead>
              <TableHead>
                Delivery
                <Tip k="delivery" />
              </TableHead>
              <TableHead>
                <span>{m('ws.c.rules')}</span>
                <Tip k="rulesver" />
              </TableHead>
              <TableHead>
                <span>{m('ws.c.last')}</span>
                <Tip k="last_sync" /> · <span>{m('ws.c.machine')}</span>
                <Tip k="machine" />
              </TableHead>
              <TableHead>
                <span className="sr-only">{m('ws.c.action')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((r) => {
              const mode = modeLabel(r.contentMode);
              const dl = deliveryLabel(r.delivery);
              return (
                <TableRow
                  key={r.id}
                  className="cursor-pointer hover:bg-accent/50"
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('a,button,[data-tip],[data-tip-raw],.tip-t')) return;
                    router.push(`/workspaces/${encodeURIComponent(r.id)}`);
                  }}
                >
                  <TableCell className="py-2">
                    <StatusChip status={r.status} drift={r.drift} />
                  </TableCell>
                  <TableCell className="py-2">
                    <Link
                      href={`/workspaces/${encodeURIComponent(r.id)}`}
                      className="mono font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <R>{r.id}</R>
                    </Link>
                    {r.projectOnly ? (
                      <span className="ml-2 align-middle">
                        <ProjectOnlyBadge />
                      </span>
                    ) : null}
                    <p className={`mono text-xs ${r.pathMissing ? 'text-error' : 'text-muted-foreground'}`}>
                      {r.pathMissing ? m('ws.nopath') : <R>{r.displayPath}</R>}
                    </p>
                  </TableCell>
                  <TableCell className="py-2">
                    <AdapterIcons r={r} />
                  </TableCell>
                  <TableCell className="mono py-2">
                    <Tip k={MODE_TIP[mode] ?? 'content'}>{mode}</Tip>
                  </TableCell>
                  <TableCell className="py-2 text-xs">
                    <Tip k={`delivery_${dl === 'committed' ? 'committed' : 'local'}`}>{dl}</Tip>
                  </TableCell>
                  <TableCell className="mono py-2">{r.rulesVersion ?? '—'}</TableCell>
                  <TableCell className="py-2 text-xs">
                    <Ago iso={r.lastSyncAt} nowMs={data.nowMs} />
                    <p className="mono text-muted-foreground">{r.lastMachine ? <R kind="machine">{r.lastMachine}</R> : '—'}</p>
                  </TableCell>
                  <TableCell className="py-2 text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      {r.disabled ? (
                        <Confirm
                          k="enableRepo"
                          repo={r.id}
                          action={setWorkspaceEnabledAction.bind(null, r.id, true)}
                          trigger={
                            <Button type="button" variant="secondary" aria-label={m('ws.enablerepo', { r: r.id })}>
                              <Icon n="play" />
                              {m('ws.enable')}
                            </Button>
                          }
                        />
                      ) : r.status === 'running' ? (
                        <Button type="button" variant="secondary" disabled aria-disabled="true">
                          <Icon n="loader" className="animate-spin" />
                          {m('ws.syncing')}
                        </Button>
                      ) : (
                        <Confirm
                          k="syncRepo"
                          repo={r.id}
                          vars={{ adapters: r.adapters.map((id) => adapterInfo(id)?.name ?? id) }}
                          action={syncWorkspace.bind(null, r.id)}
                          trigger={
                            <Button type="button" variant="secondary" aria-label={m('ws.syncrepo', { r: r.id })}>
                              <Icon n="refresh" />
                              {r.status === 'error' ? m('ws.retry') : m('ws.sync')}
                            </Button>
                          }
                        />
                      )}
                      {r.pathMissing || r.status === 'error' ? (
                        <Button
                          type="button"
                          variant="secondary"
                          aria-label={tm('merge.btn.aria', { r: r.id })}
                          onClick={() => setMerging({ id: r.id, open: true })}
                        >
                          <Icon n="gitcompare" />
                          {tm('merge.btn')}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={tm('merge.btn.aria', { r: r.id })}
                          title={tm('merge.btn.aria', { r: r.id })}
                          onClick={() => setMerging({ id: r.id, open: true })}
                        >
                          <Icon n="gitcompare" />
                        </Button>
                      )}
                      {r.disabled ? null : (
                        <Confirm
                          k="disableRepo"
                          repo={r.id}
                          action={setWorkspaceEnabledAction.bind(null, r.id, false)}
                          trigger={
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={m('ws.disablerepo', { r: r.id })}
                              title={m('ws.disablerepo', { r: r.id })}
                            >
                              <Icon n="stop" />
                            </Button>
                          }
                        />
                      )}
                      <Confirm
                        k="deleteRepo"
                        repo={r.id}
                        action={deleteWorkspaceAction.bind(null, r.id)}
                        trigger={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground hover:text-error"
                            aria-label={m('ws.deleterepo', { r: r.id })}
                            title={m('ws.deleterepo', { r: r.id })}
                          >
                            <Icon n="trash" />
                          </Button>
                        }
                      />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {data.repos.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <Icon n="folder" className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">{t('add.empty.title')}</p>
          <p className="text-xs text-muted-foreground">{t('add.empty.text')}</p>
          <Button type="button" variant="default" className="mt-3" onClick={onAdd}>
            <Icon n="plus" />
            {t('add.btn')}
          </Button>
        </div>
      ) : (
        <div className={`px-4 py-12 text-center ${list.length ? 'hidden' : ''}`}>
          <Icon n="search" className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">{m('ws.empty')}</p>
          <p className="text-xs text-muted-foreground">{m('ws.empty.h')}</p>
          <Button
            type="button"
            variant="secondary"
            className="mt-3"
            onClick={() => {
              setQ('');
              setF('all');
              setAd('all');
            }}
          >
            {m('ws.clear')}
          </Button>
        </div>
      )}
      {merging ? (
        <MergeWorkspaceDialog
          key={merging.id}
          repo={merging.id}
          open={merging.open}
          onOpenChange={(next) => setMerging((now) => (now ? { ...now, open: next } : null))}
        />
      ) : null}
    </Card>
  );
}

function DriftPanel({ data }: { data: WorkspacesViewData }) {
  const m = useM();
  const open = data.drift.filter((d) => !d.resolvedAt);
  const [sel, setSel] = useState(0);
  const [view, setView] = useState<'unified' | 'split'>('unified');
  const cur = open[Math.min(sel, Math.max(open.length - 1, 0))];
  const ids = [...new Set(open.map((d) => d.workspaceId))];
  const restoreAll = async () => {
    let last = { ok: true, message: '' };
    for (const id of ids) {
      last = await restoreWorkspace(id);
      if (!last.ok) return last;
    }
    return last;
  };
  const flagText = (d: (typeof open)[number]) => (d.flag === 'critical' ? <Tip k="flag_critical">critical</Tip> : m(`ov.flag.${d.flag}`));
  return (
    <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
      <Card size="flat" className="overflow-hidden">
        <div className="flex items-start justify-between gap-2 border-b px-4 py-3">
          <div>
            <L t={M['ws.df']!} as="h2" className="text-[15px] font-semibold" />
            <HintLine t={M['hint.ws.df']!} />
          </div>
          <StatusBadge kind="drift" tip="st_drift">
            <Icon n="alert" />
            {m('ov.open', { n: open.length })}
          </StatusBadge>
        </div>
        {open.length ? (
          <ul className="divide-y text-[13px]" role="listbox" aria-label={m('ws.df')}>
            {open.map((d, i) => (
              <li
                key={d.id}
                role="option"
                aria-selected={i === sel}
                onClick={() => setSel(i)}
                className={`cursor-pointer border-l-2 px-4 py-2.5 ${i === sel ? 'border-primary bg-accent/60' : 'border-transparent hover:bg-accent/40'}`}
              >
                <p className="mono truncate">{d.path}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  <Link href={`/workspaces/${encodeURIComponent(d.workspaceId)}`} className="mono hover:underline">
                    <R>{d.workspaceId}</R>
                  </Link>{' '}
                  · {flagText(d)} · <span className="mono">{d.detectedBy}</span>
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <div className="px-4 py-12 text-center">
            <Icon n="check" className="mx-auto size-8 text-synced" />
            <p className="mt-2 text-sm font-medium">{m('ws.df.none')}</p>
            <p className="text-xs text-muted-foreground">{m('ws.df.none.h')}</p>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 border-t bg-muted/40 px-4 py-2.5">
          <span className="mono text-xs text-muted-foreground">acc restore --all</span>
          {open.length ? (
            <Confirm
              k="restore"
              repo={ids[0]}
              vars={{ files: open.length, rulesVersion: data.rulesVersion ?? undefined }}
              cli="acc restore --all"
              action={restoreAll}
              trigger={
                <Button type="button" variant="secondary">
                  <Icon n="refresh" />
                  Restore all {open.length}
                </Button>
              }
            />
          ) : (
            <Button type="button" variant="secondary" disabled aria-disabled="true">
              <Icon n="refresh" />
              Restore all 0
            </Button>
          )}
        </div>
      </Card>

      {cur ? (
        <Card size="flat" className="min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="mono truncate text-[13px] font-medium">{cur?.path ?? '—'}</p>
              {cur ? (
                <p className="text-xs text-muted-foreground">
                  <Tip k="hash_expected">expected</Tip> <span className="mono">{cur.expected.slice(0, 7)}</span> (rules@{data.rulesVersion ?? '—'}) ·{' '}
                  <Tip k="hash_actual">actual</Tip> <span className="mono">{(cur.actual ?? '—').slice(0, 7)}</span> · detected by{' '}
                  {cur.detectedBy === 'hook' ? <Tip k="hook_sessionStart">sessionStart</Tip> : <span className="mono">{cur.detectedBy}</span>} hook · machine{' '}
                  <span className="mono">
                    <R kind="machine">{cur.machineId}</R>
                  </span>{' '}
                  ·{' '}
                  <Link href={`/workspaces/${encodeURIComponent(cur.workspaceId)}`} className="mono hover:underline">
                    <R>{cur.workspaceId}</R>
                  </Link>
                </p>
              ) : null}
            </div>
            <Segmented
              role="tablist"
              value={view}
              onValueChange={(next) => setView(next as 'unified' | 'split')}
              options={[
                { value: 'unified', label: 'Unified' },
                { value: 'split', label: 'Split' },
              ]}
            />
          </div>
          <div className="flex items-start gap-2 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
            <Icon n="lock" className="mt-0.5 text-primary" />
            <p>
              Critical/bootstrap files are restored automatically on the next session start. Local edits are not sent to the source; to keep a change, open a PR
              against <span className="mono">registry/bootstrap/</span>.
            </p>
          </div>
          <div className="overflow-x-auto py-2" role="region" aria-label="Diff: expected versus actual" tabIndex={0}>
            <div className="dl text-muted-foreground">
              <span className="n"></span>
              <span className="g"></span>
              <span className="t">{m('ws.nodiff')}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
            <span className="mono text-xs text-muted-foreground">
              {cur ? `acc sync ${cur.workspaceId} --force${cur.targetId ? ` --target ${cur.targetId}` : ''}` : 'acc sync --force'}
            </span>
            <span className="ml-auto"></span>
            <SoonButton hint={m('ws.nodiff')}>
              <Icon n="copy" />
              Copy diff
            </SoonButton>
            <SoonButton hint="Opening a file from the dashboard is not available yet">
              <Icon n="file" />
              Open file
            </SoonButton>
            <SoonButton hint="Soon: open a PR against registry/ from a local edit">
              <Icon n="ext" />
              Contribute as PR<Tag className="ml-1">soon</Tag>
            </SoonButton>
            {cur ? (
              <Confirm
                k="restore"
                repo={cur.workspaceId}
                vars={{ files: open.filter((d) => d.workspaceId === cur.workspaceId).length, rulesVersion: data.rulesVersion ?? undefined }}
                action={restoreWorkspace.bind(null, cur.workspaceId)}
                trigger={
                  <Button type="button" variant="default">
                    <Icon n="refresh" />
                    Restore from source
                  </Button>
                }
              />
            ) : (
              <Button type="button" variant="default" disabled aria-disabled="true">
                <Icon n="refresh" />
                Restore from source
              </Button>
            )}
          </div>
        </Card>
      ) : null}
      {cur ? null : (
        <EmptyState
          icon="check"
          tone="bg-synced/15 text-synced"
          title={data.repos.length === 1 ? 'No drift, the workspace is synced' : `No drift, all ${data.repos.length} workspaces synced`}
          text={`Every generated file matches rules@${data.rulesVersion ?? '—'}. Nothing to diff or restore.`}
          cli="acc sync --all --dry-run"
          className="grid place-items-center content-center gap-2 px-6 py-8 text-center"
        />
      )}
    </div>
  );
}
