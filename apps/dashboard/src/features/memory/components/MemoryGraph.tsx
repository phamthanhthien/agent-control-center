import { AppLink as Link } from '@/components/common/AppLink';
import { usePathname, useAppRouter as useRouter, useSearchParams } from '@/hooks/useAppRouter';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tag } from '@/components/ui/tag';
import { Card } from '@/components/ui/card';
import { FormSelect } from '@/components/common/FormSelect';
import type { GraphMap } from '@/services/api/types';
import { GraphLegend, GraphView, type GraphKindStyle, type GraphLinkStyle, type GraphViewNode } from './GraphView';
import { Icon } from '@/components/common/Icon';
import { MorphStateIcon } from '@/components/common/MorphStateIcon';
import { R } from '@/components/common/Redact';
import { buildModel, memoriesUnder, visibleGraph, type DrillNode } from '@/features/memory/lib/graph-drill';
import { scanGraphAction } from '@/features/memory/lib/actions';
import { useLocale, usePrefsState } from '@/hooks/usePrefs';
import { RunnerMessage, TypeTag, useRunner } from './MemoryParts';
import { MemoryText } from '@/components/common/MemoryText';

/*
 * The Graph tab of /memory and the graph on a repo's Memory tab. It opens on repos and the libraries
 * they share. Click a repo to open its packages, a package to open its modules, a module to see its memories. The panel on the right
 * describes the selected node only.
 */

type Pair = { en: string; vi: string };

const T = {
  scan: { en: 'Scan repos', vi: 'Quét repo' },
  scanHint: {
    en: 'Reads the code of every registered repo (no LLM): packages, modules, libraries, shared dependencies and a short profile.',
    vi: 'Đọc code của mọi repo đã đăng ký (không dùng LLM): package, module, thư viện, phụ thuộc chung và hồ sơ ngắn.',
  },
  empty: { en: 'No graph yet. Scan the repos to build it.', vi: 'Chưa có đồ thị. Quét repo để tạo.' },
  nothing: { en: 'Nothing matches these filters.', vi: 'Không có gì khớp bộ lọc.' },
  search: { en: 'Find a repo, package, module or memory', vi: 'Tìm repo, package, module hoặc mục' },
  repo: { en: 'Repo', vi: 'Repo' },
  anyRepo: { en: 'All repos', vi: 'Mọi repo' },
  show: { en: 'Show', vi: 'Hiện' },
  nodes: { en: 'nodes', vi: 'nút' },
  links: { en: 'links', vi: 'cạnh' },
  collapse: { en: 'Collapse all', vi: 'Thu gọn hết' },
  omitted: { en: '{n} more left out to keep it readable. Pick one repo to see its full graph.', vi: 'Còn {n} nút được ẩn để dễ đọc. Chọn một repo để xem đủ.' },
  picture: {
    en: 'Graph of repos, packages, libraries and the memories that name them',
    vi: 'Đồ thị repo, package, thư viện và các mục trí nhớ nhắc tới chúng',
  },
  howTo: {
    en: 'Click a repo to open its packages, a package to open its modules, a module to see its memories. A dashed ring marks a node you can open.',
    vi: 'Bấm repo để mở package, bấm package để mở module, bấm module để xem các mục. Vòng nét đứt là nút mở được.',
  },
  pick: { en: 'Select a node to see what is attached to it.', vi: 'Chọn một nút để xem những gì gắn với nó.' },
  open: { en: 'Open memory', vi: 'Mở mục' },
  openRepo: { en: 'Open repo page', vi: 'Mở trang repo' },
  inRepo: { en: 'In repo', vi: 'Thuộc repo' },
  memories: { en: 'memories', vi: 'mục' },
  sessions: { en: 'sessions', vi: 'phiên' },
  fromSessions: { en: 'From sessions', vi: 'Từ các phiên' },
  inside: { en: 'Inside', vi: 'Bên trong' },
  linked: { en: 'Memories', vi: 'Trí nhớ' },
  privateLibs: { en: 'Libraries used only here', vi: 'Thư viện chỉ dùng ở đây' },
  usedBy: { en: 'Shared by', vi: 'Dùng chung bởi' },
  seen: { en: 'seen', vi: 'gặp' },
  expand: { en: 'Open', vi: 'Mở' },
  close: { en: 'Close', vi: 'Đóng' },
  clear: { en: 'Clear selection', vi: 'Bỏ chọn' },
  deps: { en: 'Show which packages use each other', vi: 'Hiện package nào dùng package nào' },
  depsHint: {
    en: 'Draws a line between two packages of the same repo when one needs the other. Open a repo first.',
    vi: 'Vẽ đường nối giữa các package cùng repo khi package này cần package kia. Hãy mở repo trước.',
  },
  'kind.repo': { en: 'Repo', vi: 'Repo' },
  'kind.package': { en: 'Package', vi: 'Package' },
  'kind.module': { en: 'Module', vi: 'Module' },
  'kind.lib': { en: 'Shared library', vi: 'Thư viện dùng chung' },
  'kind.service': { en: 'Service', vi: 'Service' },
  'kind.memory': { en: 'Memory', vi: 'Mục trí nhớ' },
  'kind.other': { en: 'Memories with no module', vi: 'Mục chưa gắn module' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;

function useT() {
  const lang = useLocale();
  return (key: TKey) => T[key][lang] ?? T[key].en;
}

const KINDS: Record<string, GraphKindStyle> = {
  repo: { shape: 'square', color: 'var(--chart-1)', size: 9 },
  package: { shape: 'diamond', color: 'var(--chart-2)', size: 6 },
  module: { shape: 'ring', color: 'var(--chart-3)', size: 5 },
  lib: { shape: 'triangle', color: 'var(--chart-4)', size: 6 },
  service: { shape: 'hexagon', color: 'var(--chart-2)', size: 7 },
  other: { shape: 'hexagon', color: 'var(--chart-5)', size: 6 },
  memory: { shape: 'circle', color: 'var(--chart-5)', size: 4.5 },
};

const LINKS: Record<string, GraphLinkStyle> = {
  contains: { color: 'var(--muted-foreground)', width: 1 },
  uses: { color: 'var(--primary)', dashed: true, width: 1 },
  mentions: { color: 'var(--chart-5)', width: 0.8 },
  depends_on: { color: 'var(--chart-2)', dashed: true, width: 1.2 },
};

const KIND_ORDER = ['repo', 'package', 'module', 'lib', 'service', 'other', 'memory'] as const;
/** Kinds a person can switch off. `other` follows `memory`. */
const FILTER_KINDS = ['package', 'module', 'lib', 'service', 'memory'] as const;
/** Labels of packages and modules are drawn while the picture has no more nodes than this. */
const LABEL_LIMIT = 40;

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button type="button" variant={on ? 'secondary' : 'ghost'} size="compact" aria-pressed={on} onClick={onClick}>
      <MorphStateIcon off="minusbar" on="check" state={on} />
      {children}
    </Button>
  );
}

export function GraphPanel({
  map,
  repos = [],
  repo = '',
  scan = false,
  urlRepo = false,
}: {
  map: GraphMap;
  /** Repos to pick from (full page only). */
  repos?: string[];
  repo?: string;
  /** Show the "Scan repos" bar. */
  scan?: boolean;
  /** The repo filter is the `repo` URL parameter (the Graph tab); else the graph is already for one repo. */
  urlRepo?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [{ redact }] = usePrefsState();
  const runner = useRunner();
  const model = useMemo(() => buildModel(map), [map]);
  const [q, setQ] = useState('');
  const [hiddenKinds, setHiddenKinds] = useState<Set<string>>(new Set());
  const [packageDeps, setPackageDeps] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // With a single repo the picture opens on its packages already.
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const repoIds = model.roots.filter((id) => model.nodes.get(id)?.kind === 'repo');
    const own = repo ? repoIds.filter((id) => model.nodes.get(id)?.workspace === repo) : [];
    return new Set(own.length > 0 ? own : repoIds.length === 1 ? repoIds : []);
  });

  const view = useMemo(() => visibleGraph(model, { expanded, q, hiddenKinds, packageDeps }), [model, expanded, q, hiddenKinds, packageDeps]);
  const shown = useMemo(() => new Map(view.nodes.map((node) => [node.id, node])), [view.nodes]);
  const chosen = selected ? (model.nodes.get(selected) ?? null) : null;

  const flip = (key: string) => {
    const next = new Set(hiddenKinds);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setHiddenKinds(next);
  };
  const toggleOpen = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  };
  const select = (id: string | null) => {
    setSelected(id);
    if (!id) return;
    const next = new Set(expanded);
    // Show the path to the node, so a pick from the side panel is never hidden.
    for (let at = model.nodes.get(id)?.parent; at; at = model.nodes.get(at)?.parent) next.add(at);
    if (model.nodes.get(id)?.expandable) {
      // A second click on the selected node closes it.
      if (next.has(id) && selected === id) next.delete(id);
      else next.add(id);
    }
    setExpanded(next);
  };

  const kindLabel = (kind: string): string => t(`kind.${kind}` as TKey);
  const nameOf = (node: Pick<DrillNode, 'kind' | 'label'>): string => {
    if (node.kind === 'memory') return redact ? '•••' : node.label;
    if (node.kind === 'repo' && redact) return 'repo-•••';
    return node.label;
  };
  const crowded = view.nodes.length > LABEL_LIMIT;
  const viewNodes: GraphViewNode[] = useMemo(
    () =>
      view.nodes.map((node) => ({
        id: node.id,
        kind: node.kind,
        group: node.workspace,
        weight: node.kind === 'memory' ? 0 : node.memories,
        label: node.kind === 'repo' && node.memories > 0 ? `${nameOf(node)} · ${node.memories}` : nameOf(node),
        alwaysLabel: node.kind === 'repo' || node.kind === 'lib' || node.kind === 'other' || (!crowded && node.kind !== 'memory'),
        open: node.expandable && !node.expanded,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view.nodes, redact, crowded]
  );

  const setRepo = (value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set('repo', value);
    else next.delete('repo');
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const present = new Set<string>(map.nodes.map((node) => node.kind));
  if (model.nodes.size > 0 && [...model.nodes.values()].some((node) => node.kind === 'other')) present.add('other');
  const legendKinds = KIND_ORDER.filter((kind) => present.has(kind));
  const memoryKind = (node: DrillNode) => node.kind === 'memory';

  const childButton = (id: string) => {
    const node = model.nodes.get(id)!;
    return (
      <li key={id}>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="h-auto justify-start py-0.5 text-left text-[11px] font-medium hover:underline"
          onClick={() => select(id)}
        >
          {memoryKind(node) ? <MemoryText>{node.label}</MemoryText> : nameOf(node)}
        </Button>
      </li>
    );
  };

  const detail = () => {
    if (!chosen) return <p className="text-[13px] text-muted-foreground">{t('pick')}</p>;
    const memory = chosen.source?.memory;
    const children = chosen.childIds.map((id) => model.nodes.get(id)!).filter((node) => node.kind !== 'memory');
    const below = chosen.kind === 'memory' ? [] : memoriesUnder(model, chosen.id, 10);
    const libs = chosen.kind === 'repo' ? (model.privateLibs.get(chosen.workspace ?? '') ?? []) : [];
    const owners =
      chosen.kind === 'lib' ? chosen.owners.map((id) => model.nodes.get(id)).filter((node): node is NonNullable<typeof node> => Boolean(node)) : [];
    return (
      <section className="space-y-3" aria-live="polite">
        <div className="flex flex-wrap items-center gap-2">
          {memory ? <TypeTag type={memory.type as never} /> : <Tag>{kindLabel(chosen.kind)}</Tag>}
          <Button type="button" variant="ghost" size="compact" className="ml-auto" onClick={() => setSelected(null)}>
            {t('clear')}
          </Button>
        </div>
        <p className="text-[13px] leading-snug font-medium break-words">
          {memoryKind(chosen) ? <MemoryText>{chosen.label}</MemoryText> : chosen.kind === 'repo' ? <R kind="repo">{chosen.label}</R> : nameOf(chosen)}
        </p>
        {chosen.workspace && chosen.kind !== 'repo' ? (
          <p className="text-xs text-muted-foreground">
            {t('inRepo')}{' '}
            <span className="mono">
              <R kind="repo">{chosen.workspace}</R>
            </span>
          </p>
        ) : null}
        {chosen.kind !== 'memory' ? (
          <p className="mono text-xs text-muted-foreground">
            {chosen.memories} {t('memories')}
            {chosen.kind === 'repo' && chosen.source?.sessions !== undefined ? ` · ${chosen.source.sessions} ${t('sessions')}` : ''}
          </p>
        ) : null}
        {memory ? (
          <>
            <p className="mono text-xs text-muted-foreground">
              {memory.status} · {t('seen')} {memory.count}×
            </p>
            <Button render={<Link href={`/memory/${encodeURIComponent(memory.id)}`} />} nativeButton={false} variant="default" size="compact">
              <Icon n="ext" />
              {t('open')}
            </Button>
            {chosen.source?.sessionIds?.length ? (
              <div className="space-y-1">
                <p className="lbl">{t('fromSessions')}</p>
                <ul className="flex flex-wrap gap-1">
                  {chosen.source.sessionIds.map((id) => (
                    <li key={id}>
                      <Link className="tag mono hover:underline" href={`/sessions/${encodeURIComponent(id)}`}>
                        {id.slice(0, 8)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}
        {chosen.kind === 'repo' && chosen.workspace ? (
          <Button
            render={<Link href={`/workspaces/${encodeURIComponent(chosen.workspace)}?tab=memory`} />}
            nativeButton={false}
            variant="secondary"
            size="compact"
          >
            <Icon n="ext" />
            {t('openRepo')}
          </Button>
        ) : null}
        {chosen.expandable ? (
          <Button type="button" variant="secondary" size="compact" onClick={() => toggleOpen(chosen.id)}>
            <MorphStateIcon off="plus" on="minusbar" state={expanded.has(chosen.id)} />
            {expanded.has(chosen.id) ? t('close') : t('expand')}
          </Button>
        ) : null}
        {owners.length > 0 ? (
          <div className="space-y-1">
            <p className="lbl">{t('usedBy')}</p>
            <ul className="flex flex-wrap gap-1">{owners.map((node) => childButton(node.id))}</ul>
          </div>
        ) : null}
        {children.length > 0 ? (
          <div className="space-y-1">
            <p className="lbl">{t('inside')}</p>
            <ul className="flex max-h-40 flex-wrap gap-1 overflow-auto">{children.slice(0, 60).map((node) => childButton(node.id))}</ul>
          </div>
        ) : null}
        {libs.length > 0 ? (
          <div className="space-y-1">
            <p className="lbl">{t('privateLibs')}</p>
            <ul className="flex flex-wrap gap-1">
              {libs.slice(0, 30).map((name) => (
                <li key={name}>
                  <Tag>{name}</Tag>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {below.length > 0 ? (
          <div className="space-y-1">
            <p className="lbl">{t('linked')}</p>
            <ul className="space-y-1">
              {below.map((node) => (
                <li key={node.id} className="text-[13px] leading-snug">
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="h-auto justify-start px-0 text-left text-[13px] font-normal text-foreground"
                    onClick={() => select(node.id)}
                  >
                    <MemoryText>{node.label}</MemoryText>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    );
  };

  return (
    <div className="space-y-3">
      {scan ? (
        <Card size="flat" className="flex flex-wrap items-center gap-3 p-4">
          <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{t('scanHint')}</p>
          <Button type="button" variant="default" disabled={runner.pending} onClick={() => runner.run(() => scanGraphAction())}>
            {/* Turns into a tick once the scan has finished well. */}
            <MorphStateIcon off="refresh" on="check" state={!runner.pending && runner.ok && runner.message !== null} />
            {t('scan')}
          </Button>
          <RunnerMessage runner={runner} />
        </Card>
      ) : null}
      {map.nodes.length === 0 ? (
        <Card size="flat" render={<p />} className="px-4 py-6 text-center text-[13px] text-muted-foreground">
          {t('empty')}
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2" role="search">
            <div className="relative">
              <Icon n="search" className="pointer-events-none absolute top-2 left-2.5 text-muted-foreground" />
              <Input
                className="w-72 pl-8"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label={t('search')}
                placeholder={t('search')}
                autoComplete="off"
              />
            </div>
            {urlRepo && repos.length > 0 ? (
              <>
                <label className="sr-only" htmlFor="g-repo">
                  {t('repo')}
                </label>
                <FormSelect
                  id="g-repo"
                  value={repo}
                  allowEmpty
                  emptyLabel={t('anyRepo')}
                  onValueChange={setRepo}
                  options={repos.map((id) => ({ value: id, label: redact ? 'repo-•••' : id }))}
                />
              </>
            ) : null}
            <span className="lbl ml-2">{t('show')}</span>
            {FILTER_KINDS.filter((kind) => present.has(kind)).map((kind) => (
              <Toggle key={kind} on={!hiddenKinds.has(kind)} onClick={() => flip(kind)}>
                {kindLabel(kind)}
              </Toggle>
            ))}
            <label className="ml-2 inline-flex items-center gap-2 text-[13px]" title={t('depsHint')}>
              <Switch checked={packageDeps} onCheckedChange={setPackageDeps} aria-label={t('deps')} />
              {t('deps')}
            </label>
            <Button type="button" variant="ghost" size="compact" className="ml-auto" disabled={expanded.size === 0} onClick={() => setExpanded(new Set())}>
              <Icon n="minus" />
              {t('collapse')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <GraphLegend
              kinds={Object.fromEntries(legendKinds.map((kind) => [kind, KINDS[kind]!]))}
              labels={Object.fromEntries(legendKinds.map((kind) => [kind, kindLabel(kind)]))}
            />
            <span className="mono text-xs text-muted-foreground">
              {view.nodes.length} {t('nodes')} · {view.links.length} {t('links')}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{t('howTo')}</p>
          {map.omitted > 0 ? <p className="text-xs text-muted-foreground">{t('omitted').replace('{n}', String(map.omitted))}</p> : null}
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
            {view.nodes.length === 0 ? (
              <Card size="flat" render={<p />} className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                {t('nothing')}
              </Card>
            ) : (
              <GraphView
                nodes={viewNodes}
                links={view.links}
                kinds={KINDS}
                linkKinds={LINKS}
                selectedId={selected && shown.has(selected) ? selected : null}
                onSelect={select}
                label={t('picture')}
              />
            )}
            <Card size="flat" render={<aside />} className="max-h-[34rem] overflow-auto p-3" aria-label={t('pick')}>
              {detail()}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
