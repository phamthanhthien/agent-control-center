'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Input } from '@acc/ui/components/input';
import { Tag } from '@acc/ui/components/tag';
import type { GraphMap, GraphNode } from '@acc/db';
import { GraphLegend, GraphView, type GraphKindStyle, type GraphLinkStyle, type GraphViewLink, type GraphViewNode } from '@/components/acc/graph-view';
import { Icon } from '@/components/acc/icon';
import { R } from '@/components/acc/redact';
import { scanGraphAction } from '@/lib/memory-actions';
import { useLocale, usePrefs } from '@/lib/prefs';
import { MemoryText, RunnerMessage, TypeTag, useRunner } from './memory-parts';

/*
 * The Graph tab of /memory and the graph on a repo's Memory tab (docs/spec-memory.md §8.1): repos, packages, modules and libraries
 * found in the code, the memories that name them, and the edges between them (what a repo contains, uses and shares with another).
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
  search: { en: 'Find a node or memory', vi: 'Tìm nút hoặc mục' },
  repo: { en: 'Repo', vi: 'Repo' },
  anyRepo: { en: 'All repos', vi: 'Mọi repo' },
  show: { en: 'Show', vi: 'Hiện' },
  edges: { en: 'Edges', vi: 'Cạnh' },
  nodes: { en: 'nodes', vi: 'nút' },
  links: { en: 'links', vi: 'cạnh' },
  omitted: { en: '{n} more left out to keep it readable. Pick one repo to see its full graph.', vi: 'Còn {n} nút được ẩn để dễ đọc. Chọn một repo để xem đủ.' },
  picture: {
    en: 'Graph of repos, packages, libraries and the memories that name them',
    vi: 'Đồ thị repo, package, thư viện và các mục trí nhớ nhắc tới chúng',
  },
  pick: { en: 'Click a node to see what is attached to it.', vi: 'Bấm một nút để xem những gì gắn với nó.' },
  open: { en: 'Open memory', vi: 'Mở mục' },
  inRepo: { en: 'In repo', vi: 'Thuộc repo' },
  named: { en: 'Memories that name it', vi: 'Mục nhắc tới nó' },
  connected: { en: 'Connected to', vi: 'Nối với' },
  seen: { en: 'seen', vi: 'gặp' },
  list: { en: 'All nodes', vi: 'Mọi nút' },
  clear: { en: 'Clear selection', vi: 'Bỏ chọn' },
  'kind.repo': { en: 'Repo', vi: 'Repo' },
  'kind.package': { en: 'Package', vi: 'Package' },
  'kind.module': { en: 'Module', vi: 'Module' },
  'kind.lib': { en: 'Library', vi: 'Thư viện' },
  'kind.memory': { en: 'Memory', vi: 'Mục trí nhớ' },
  'link.contains': { en: 'contains', vi: 'chứa' },
  'link.uses': { en: 'uses', vi: 'dùng' },
  'link.depends_on': { en: 'depends on', vi: 'phụ thuộc' },
  'link.shares': { en: 'shared between repos', vi: 'dùng chung giữa repo' },
  'link.mentions': { en: 'memory names it', vi: 'mục nhắc tới' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;

function useT() {
  const lang = useLocale();
  return (key: TKey) => T[key][lang] ?? T[key].en;
}

const KINDS: Record<string, GraphKindStyle> = {
  repo: { shape: 'square', color: 'var(--chart-1)', size: 8 },
  package: { shape: 'diamond', color: 'var(--chart-2)', size: 5.5 },
  module: { shape: 'ring', color: 'var(--chart-3)', size: 4.5 },
  lib: { shape: 'triangle', color: 'var(--chart-4)', size: 5 },
  memory: { shape: 'circle', color: 'var(--chart-5)', size: 4.5 },
};

const LINKS: Record<string, GraphLinkStyle> = {
  contains: { color: 'var(--border)' },
  uses: { color: 'var(--border)' },
  depends_on: { color: 'var(--muted-foreground)' },
  shares_lib: { color: 'var(--primary)', dashed: true, width: 1.6 },
  shares_package: { color: 'var(--primary)', dashed: true, width: 1.6 },
  mentions: { color: 'var(--chart-5)', width: 0.8 },
};

const KIND_ORDER = ['repo', 'package', 'module', 'lib', 'memory'] as const;
const LINK_GROUPS = ['contains', 'uses', 'depends_on', 'shares', 'mentions'] as const;
const LINK_GROUP_OF = (kind: string): (typeof LINK_GROUPS)[number] => (kind.startsWith('shares_') ? 'shares' : (kind as (typeof LINK_GROUPS)[number]));
const LIST_MAX = 120;

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button type="button" variant={on ? 'secondary' : 'ghost'} size="compact" aria-pressed={on} onClick={onClick}>
      <Icon n={on ? 'check' : 'minus'} />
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
  const [{ redact }] = usePrefs();
  const runner = useRunner();
  const [q, setQ] = useState('');
  const [hiddenKinds, setHiddenKinds] = useState<Set<string>>(new Set());
  const [hiddenLinks, setHiddenLinks] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);

  const flip = (set: Set<string>, setter: (next: Set<string>) => void, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setter(next);
  };

  const byId = useMemo(() => new Map(map.nodes.map((node) => [node.id, node])), [map.nodes]);
  const shownLinks = useMemo(() => map.links.filter((link) => !hiddenLinks.has(LINK_GROUP_OF(link.kind))), [map.links, hiddenLinks]);
  const { nodes, links } = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let keep = map.nodes.filter((node) => !hiddenKinds.has(node.kind));
    if (needle) {
      const hit = new Set(
        keep.filter((node) => node.label.toLowerCase().includes(needle) || (node.workspace ?? '').toLowerCase().includes(needle)).map((node) => node.id)
      );
      const withNeighbours = new Set(hit);
      for (const link of shownLinks) {
        if (hit.has(link.src)) withNeighbours.add(link.dst);
        if (hit.has(link.dst)) withNeighbours.add(link.src);
      }
      keep = keep.filter((node) => withNeighbours.has(node.id));
    }
    const ids = new Set(keep.map((node) => node.id));
    return { nodes: keep, links: shownLinks.filter((link) => ids.has(link.src) && ids.has(link.dst)) };
  }, [map.nodes, shownLinks, hiddenKinds, q]);

  const labelOf = (node: GraphNode): string =>
    node.kind === 'memory' ? (redact ? '•••' : node.label) : redact && node.kind === 'repo' ? 'repo-•••' : node.label;
  const viewNodes: GraphViewNode[] = useMemo(
    () => nodes.map((node) => ({ id: node.id, kind: node.kind, group: node.workspace, weight: node.memories, label: labelOf(node) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodes, redact]
  );
  const viewLinks: GraphViewLink[] = links;
  const kindLabels = Object.fromEntries(KIND_ORDER.map((kind) => [kind, t(`kind.${kind}` as TKey)]));
  const present = new Set(map.nodes.map((node) => node.kind));
  const presentLinks = new Set(map.links.map((link) => LINK_GROUP_OF(link.kind)));
  const chosen = selected ? byId.get(selected) : undefined;

  const neighbours = useMemo(() => {
    if (!selected) return [] as GraphNode[];
    const ids = new Set<string>();
    for (const link of map.links) {
      if (link.src === selected) ids.add(link.dst);
      if (link.dst === selected) ids.add(link.src);
    }
    return [...ids].map((id) => byId.get(id)).filter((node): node is GraphNode => Boolean(node));
  }, [selected, map.links, byId]);
  const memoriesOf = neighbours.filter((node) => node.kind === 'memory');
  const others = neighbours.filter((node) => node.kind !== 'memory');

  const setRepo = (value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set('repo', value);
    else next.delete('repo');
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const nodeName = (node: GraphNode) =>
    node.kind === 'memory' ? <MemoryText>{node.label}</MemoryText> : <R kind={node.kind === 'repo' ? 'repo' : undefined}>{node.label}</R>;

  return (
    <div className="space-y-3">
      {scan ? (
        <div className="card flex flex-wrap items-center gap-3 p-4">
          <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{t('scanHint')}</p>
          <Button type="button" variant="default" disabled={runner.pending} onClick={() => runner.run(() => scanGraphAction())}>
            <Icon n="refresh" />
            {t('scan')}
          </Button>
          <RunnerMessage runner={runner} />
        </div>
      ) : null}
      {map.nodes.length === 0 ? (
        <p className="card px-4 py-6 text-center text-[13px] text-muted-foreground">{t('empty')}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2" role="search">
            <div className="relative">
              <Icon n="search" className="pointer-events-none absolute top-2 left-2.5 text-muted-foreground" />
              <Input
                className="w-60 pl-8"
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
                <select id="g-repo" className="inp" value={repo} onChange={(e) => setRepo(e.target.value)}>
                  <option value="">{t('anyRepo')}</option>
                  {repos.map((id) => (
                    <option key={id} value={id}>
                      {redact ? 'repo-•••' : id}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <span className="lbl ml-2">{t('show')}</span>
            {KIND_ORDER.filter((kind) => present.has(kind)).map((kind) => (
              <Toggle key={kind} on={!hiddenKinds.has(kind)} onClick={() => flip(hiddenKinds, setHiddenKinds, kind)}>
                {kindLabels[kind]}
              </Toggle>
            ))}
            <span className="lbl ml-2">{t('edges')}</span>
            {LINK_GROUPS.filter((group) => presentLinks.has(group)).map((group) => (
              <Toggle key={group} on={!hiddenLinks.has(group)} onClick={() => flip(hiddenLinks, setHiddenLinks, group)}>
                {t(`link.${group}` as TKey)}
              </Toggle>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <GraphLegend kinds={Object.fromEntries(KIND_ORDER.filter((kind) => present.has(kind)).map((kind) => [kind, KINDS[kind]!]))} labels={kindLabels} />
            <span className="mono text-xs text-muted-foreground">
              {nodes.length} {t('nodes')} · {links.length} {t('links')}
            </span>
          </div>
          {map.omitted > 0 ? <p className="text-xs text-muted-foreground">{t('omitted').replace('{n}', String(map.omitted))}</p> : null}
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
            {nodes.length === 0 ? (
              <p className="card px-4 py-6 text-center text-[13px] text-muted-foreground">{t('nothing')}</p>
            ) : (
              <GraphView
                nodes={viewNodes}
                links={viewLinks}
                kinds={KINDS}
                linkKinds={LINKS}
                selectedId={selected && ids(nodes).has(selected) ? selected : null}
                onSelect={setSelected}
                label={t('picture')}
              />
            )}
            <aside className="card max-h-[34rem] space-y-3 overflow-auto p-3" aria-label={t('list')}>
              {chosen ? (
                <section className="space-y-2" aria-live="polite">
                  <div className="flex flex-wrap items-center gap-2">
                    {chosen.kind === 'memory' && chosen.memory ? (
                      <TypeTag type={chosen.memory.type as never} />
                    ) : (
                      <Tag>{kindLabels[chosen.kind] ?? chosen.kind}</Tag>
                    )}
                    <Button type="button" variant="ghost" size="compact" className="ml-auto" onClick={() => setSelected(null)}>
                      {t('clear')}
                    </Button>
                  </div>
                  <p className="text-[13px] leading-snug font-medium break-words">{nodeName(chosen)}</p>
                  {chosen.workspace ? (
                    <p className="text-xs text-muted-foreground">
                      {t('inRepo')} <span className="mono">{<R kind="repo">{chosen.workspace}</R>}</span>
                    </p>
                  ) : null}
                  {chosen.kind === 'memory' && chosen.memory ? (
                    <>
                      <p className="mono text-xs text-muted-foreground">
                        {chosen.memory.status} · {t('seen')} {chosen.memory.count}×
                      </p>
                      <Button render={<Link href={`/memory/${encodeURIComponent(chosen.memory.id)}`} />} nativeButton={false} variant="default" size="compact">
                        <Icon n="ext" />
                        {t('open')}
                      </Button>
                    </>
                  ) : null}
                  {memoriesOf.length > 0 ? (
                    <div className="space-y-1">
                      <p className="lbl">{t('named')}</p>
                      <ul className="space-y-1">
                        {memoriesOf.map((node) => (
                          <li key={node.id} className="text-[13px] leading-snug">
                            <button type="button" className="text-left hover:underline" onClick={() => setSelected(node.id)}>
                              <MemoryText>{node.label}</MemoryText>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {others.length > 0 ? (
                    <div className="space-y-1">
                      <p className="lbl">{t('connected')}</p>
                      <ul className="flex flex-wrap gap-1">
                        {others.slice(0, 40).map((node) => (
                          <li key={node.id}>
                            <button type="button" className="tag hover:underline" onClick={() => setSelected(node.id)}>
                              {nodeName(node)}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </section>
              ) : (
                <p className="text-[13px] text-muted-foreground">{t('pick')}</p>
              )}
              <div className="space-y-1 border-t pt-2">
                <p className="lbl">{t('list')}</p>
                <ul className="space-y-0.5">
                  {nodes.slice(0, LIST_MAX).map((node) => (
                    <li key={node.id}>
                      <button
                        type="button"
                        aria-pressed={node.id === selected}
                        className={`flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left text-xs hover:bg-accent ${node.id === selected ? 'bg-accent' : ''}`}
                        onClick={() => setSelected(node.id === selected ? null : node.id)}
                      >
                        <span className="lbl w-14 shrink-0">{kindLabels[node.kind] ?? node.kind}</span>
                        <span className="min-w-0 flex-1 truncate">{nodeName(node)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

function ids(nodes: GraphNode[]): Set<string> {
  return new Set(nodes.map((node) => node.id));
}
