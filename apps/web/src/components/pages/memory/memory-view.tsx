'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Tag } from '@acc/ui/components/tag';
import { Input } from '@acc/ui/components/input';
import { Textarea } from '@acc/ui/components/textarea';
import { Icon } from '@/components/acc/icon';
import { R } from '@/components/acc/redact';
import { addMemoryAction, memoryBulkAction, purgeMemoryAction, scanGraphAction, type BulkOp } from '@/lib/memory-actions';
import type { GraphTabData, MemoryListData } from '@/lib/memory';
import { MEMORY_TABS, type MemoryTab } from '@/lib/memory-shared';
import { useLocale } from '@/lib/prefs';
import { Ago } from '@/components/pages/monitor/common';
import { ExportPanel, ImportPanel } from './memory-import';
import { ReviewPanel } from './memory-review';
import { MemoryActions, MemoryLink, MemoryText, RunnerMessage, ScopeCell, StateChips, TypeTag, useMT, useRunner, type MKey } from './memory-parts';
import type { RecallLogRow } from '@acc/db';

type Pair = { en: string; vi: string };

const T = {
  search: { en: 'Search memories', vi: 'Tìm trong trí nhớ' },
  repo: { en: 'Repo', vi: 'Repo' },
  anyRepo: { en: 'All repos', vi: 'Mọi repo' },
  anyScope: { en: 'Any scope', vi: 'Mọi phạm vi' },
  anyType: { en: 'Any type', vi: 'Mọi loại' },
  anyStatus: { en: 'Any status', vi: 'Mọi trạng thái' },
  anySource: { en: 'Any source', vi: 'Mọi nguồn' },
  anyTool: { en: 'Any tool', vi: 'Mọi tool' },
  since: { en: 'Since', vi: 'Từ ngày' },
  pinnedOnly: { en: 'Pinned only', vi: 'Chỉ mục ghim' },
  clear: { en: 'Clear filters', vi: 'Xoá bộ lọc' },
  add: { en: 'Add memory', vi: 'Thêm mục' },
  addText: { en: 'One sentence that makes sense on its own (max 300 characters)', vi: 'Một câu tự đủ nghĩa (tối đa 300 ký tự)' },
  save: { en: 'Save', vi: 'Lưu' },
  cancel: { en: 'Cancel', vi: 'Huỷ' },
  scope: { en: 'Scope', vi: 'Phạm vi' },
  global: { en: 'Global', vi: 'Toàn cục' },
  thisRepo: { en: 'One repo', vi: 'Một repo' },
  pending: { en: 'Save as unconfirmed', vi: 'Lưu là chưa xác nhận' },
  empty: {
    en: 'No memories here yet. Add one, import a file, or let an agent call memory_save.',
    vi: 'Chưa có mục nào ở đây. Thêm một mục, nhập file, hoặc để agent gọi memory_save.',
  },
  emptyReview: { en: 'Nothing is waiting for review.', vi: 'Không có gì chờ duyệt.' },
  emptyFilter: { en: 'No memory matches these filters.', vi: 'Không có mục nào khớp bộ lọc.' },
  selected: { en: 'selected', vi: 'đã chọn' },
  selectAll: { en: 'Select all on this page', vi: 'Chọn hết trang này' },
  select: { en: 'Select', vi: 'Chọn' },
  prev: { en: 'Previous', vi: 'Trước' },
  next: { en: 'Next', vi: 'Sau' },
  of: { en: 'of', vi: 'trên' },
  purge: { en: 'Purge forgotten now', vi: 'Dọn mục đã quên ngay' },
  purgeHint: { en: 'Forgotten memories are purged after 30 days.', vi: 'Mục đã quên bị xoá sau 30 ngày.' },
  scan: { en: 'Scan repos', vi: 'Quét repo' },
  scanHint: {
    en: 'Reads the code of every registered repo (no LLM): packages, modules, libraries, shared dependencies and a short profile.',
    vi: 'Đọc code của mọi repo đã đăng ký (không dùng LLM): package, module, thư viện, phụ thuộc chung và hồ sơ ngắn.',
  },
  noGraph: { en: 'No graph yet. Scan the repos to build it.', vi: 'Chưa có đồ thị. Quét repo để tạo.' },
  profile: { en: 'Profile', vi: 'Hồ sơ' },
  manual: { en: 'written by hand', vi: 'viết tay' },
  entities: { en: 'Entities', vi: 'Thực thể' },
  shared: { en: 'Shared between repos', vi: 'Dùng chung giữa các repo' },
  edges: { en: 'edges', vi: 'cạnh' },
  noRecalls: {
    en: 'Nothing was recalled yet. Recalls are logged when an agent calls memory_search, and when memories are injected at session start.',
    vi: 'Chưa có lần nạp nào. Log ghi khi agent gọi memory_search và khi trí nhớ được nạp đầu phiên.',
  },
  when: { en: 'When', vi: 'Lúc' },
  path: { en: 'Path', vi: 'Đường nạp' },
  session: { en: 'Session', vi: 'Phiên' },
  rank: { en: 'Rank', vi: 'Hạng' },
  score: { en: 'Score', vi: 'Điểm' },
  proposed: { en: '{n} memories were proposed for deletion by an agent.', vi: '{n} mục được agent đề nghị xoá.' },
  tools: { en: 'Import and export', vi: 'Nhập và xuất' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;

function useT() {
  const lang = useLocale();
  return (k: TKey) => T[k][lang] ?? T[k].en;
}

const TYPES = ['decision', 'fix', 'convention', 'lesson', 'fact'] as const;
const STATUSES = ['active', 'pending', 'archived', 'superseded', 'forgotten'] as const;
const METHODS = ['user', 'agent', 'auto-rule', 'llm', 'import'] as const;
const TAB_LABEL: Record<MemoryTab, MKey> = { all: 'tab.all', review: 'tab.review', archive: 'tab.archive', graph: 'tab.graph', recalls: 'tab.recalls' };

function tabCount(tab: MemoryTab, data: MemoryListData): number | null {
  if (tab === 'all') return data.counts.all;
  if (tab === 'review') return data.counts.review + data.counts.pairs;
  if (tab === 'archive') return data.counts.archived + data.counts.superseded + data.counts.forgotten;
  return null;
}

function FilterBar({ data }: { data: MemoryListData }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(data.filters.q);
  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('page');
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const f = data.filters;
  const active = Object.values(f).some(Boolean);
  const sel = (id: string, label: string, key: string, value: string, any: string, items: [string, string][]) => (
    <>
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="inp" value={value} onChange={(e) => set(key, e.target.value || null)}>
        <option value="">{any}</option>
        {items.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </>
  );
  return (
    <div className="flex flex-wrap items-center gap-2" role="search">
      <form
        className="relative"
        onSubmit={(e) => {
          e.preventDefault();
          set('q', q.trim() || null);
        }}
      >
        <Icon n="search" className="pointer-events-none absolute top-2 left-2.5 text-muted-foreground" />
        <Input className="w-64 pl-8" value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('search')} placeholder={t('search')} autoComplete="off" />
      </form>
      {sel(
        'f-repo',
        t('repo'),
        'repo',
        f.repo,
        t('anyRepo'),
        data.repos.filter((item) => item.workspace).map((item) => [item.workspace!, `${item.workspace} (${item.count})`])
      )}
      {sel('f-scope', t('scope'), 'scope', f.scope, t('anyScope'), [
        ['global', t('global')],
        ['repo', t('thisRepo')],
      ])}
      {sel(
        'f-type',
        'type',
        'type',
        f.type,
        t('anyType'),
        TYPES.map((x) => [x, x])
      )}
      {data.tab === 'all' || data.tab === 'archive'
        ? sel(
            'f-status',
            'status',
            'status',
            f.status,
            t('anyStatus'),
            STATUSES.map((x) => [x, x])
          )
        : null}
      {sel(
        'f-method',
        'source',
        'method',
        f.method,
        t('anySource'),
        METHODS.map((x) => [x, x])
      )}
      {data.tools.length
        ? sel(
            'f-tool',
            'tool',
            'tool',
            f.tool,
            t('anyTool'),
            data.tools.map((x) => [x, x])
          )
        : null}
      <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        {t('since')}
        <Input type="date" value={f.since} onChange={(e) => set('since', e.target.value || null)} />
      </label>
      <label className="inline-flex items-center gap-1.5 text-[13px]">
        <input type="checkbox" checked={f.pinned === '1'} onChange={(e) => set('pinned', e.target.checked ? '1' : null)} />
        {t('pinnedOnly')}
      </label>
      {active ? (
        <Button render={<Link href={`${pathname}?tab=${data.tab}`} scroll={false} />} nativeButton={false} variant="ghost">
          {t('clear')}
        </Button>
      ) : null}
    </div>
  );
}

function AddForm({ data, onDone }: { data: MemoryListData; onDone: () => void }) {
  const t = useT();
  const m = useMT();
  const runner = useRunner();
  const [text, setText] = useState('');
  const [type, setType] = useState<(typeof TYPES)[number]>('fact');
  const [scope, setScope] = useState<'global' | 'repo'>('global');
  const [workspace, setWorkspace] = useState(data.filters.repo);
  const [pending, setPending] = useState(false);
  const needRepo = scope === 'repo' && !workspace;
  return (
    <form
      className="card space-y-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        runner.run(
          () => addMemoryAction({ text, type, scope, workspace: scope === 'repo' || workspace ? workspace : null, pending }),
          (result) => {
            if (result.ok) {
              setText('');
              onDone();
            }
          }
        );
      }}
    >
      <label className="block space-y-1 text-xs">
        <span className="text-muted-foreground">{t('addText')}</span>
        <Textarea className="h-20" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} required />
        <span className="mono text-muted-foreground">{text.length}/300</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs">
          <span className="sr-only">type</span>
          <select className="inp" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            {TYPES.map((x) => (
              <option key={x} value={x}>
                {m(`type.${x}` as MKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs">
          <span className="sr-only">{t('scope')}</span>
          <select className="inp" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
            <option value="global">{t('global')}</option>
            <option value="repo">{t('thisRepo')}</option>
          </select>
        </label>
        <label className="text-xs">
          <span className="sr-only">{t('repo')}</span>
          <select className="inp" value={workspace} onChange={(e) => setWorkspace(e.target.value)} required={scope === 'repo'}>
            <option value="">—</option>
            {data.allRepos.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5 text-[13px]">
          <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} />
          {t('pending')}
        </label>
        <Button type="submit" variant="default" disabled={runner.pending || !text.trim() || needRepo}>
          {t('save')}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('cancel')}
        </Button>
        <RunnerMessage runner={runner} />
      </div>
    </form>
  );
}

function MemoryTable({ data }: { data: MemoryListData }) {
  const t = useT();
  const m = useMT();
  const runner = useRunner();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const ids = data.rows.map((row) => row.id);
  const all = ids.length > 0 && ids.every((id) => picked.has(id));
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const bulk = (op: BulkOp, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    runner.run(
      () => memoryBulkAction(op, [...picked]),
      (result) => result.ok && setPicked(new Set())
    );
  };
  const archived = data.tab === 'archive';
  return (
    <div className="card overflow-hidden">
      {picked.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 border-b bg-muted px-3 py-2" role="toolbar" aria-label={t('selected')}>
          <span className="text-[13px] font-medium">
            {picked.size} {t('selected')}
          </span>
          {!archived ? (
            <>
              <Button type="button" variant="secondary" disabled={runner.pending} onClick={() => bulk('approve')}>
                <Icon n="check" />
                {m('approve')}
              </Button>
              <Button type="button" variant="secondary" disabled={runner.pending} onClick={() => bulk('reject')}>
                <Icon n="x" />
                {m('reject')}
              </Button>
              <Button type="button" variant="secondary" disabled={runner.pending} onClick={() => bulk('pin')}>
                <Icon n="flag" />
                {m('pin')}
              </Button>
              <Button type="button" variant="secondary" disabled={runner.pending} onClick={() => bulk('archive')}>
                <Icon n="minus" />
                {m('archive')}
              </Button>
            </>
          ) : (
            <Button type="button" variant="secondary" disabled={runner.pending} onClick={() => bulk('restore')}>
              <Icon n="history" />
              {m('restore')}
            </Button>
          )}
          <Button type="button" variant="secondary" disabled={runner.pending} onClick={() => bulk('forget', m('confirmForget'))}>
            <Icon n="trash" />
            {m('forget')}
          </Button>
          <RunnerMessage runner={runner} />
        </div>
      ) : runner.message ? (
        <div className="border-b px-3 py-2">
          <RunnerMessage runner={runner} />
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className="th w-8">
                <input type="checkbox" aria-label={t('selectAll')} checked={all} onChange={() => setPicked(all ? new Set() : new Set(ids))} />
              </th>
              <th className="th">{m('type')}</th>
              <th className="th">{m('text')}</th>
              <th className="th">{m('where')}</th>
              <th className="th text-right">{m('confidence')}</th>
              <th className="th text-right">{m('seen')}</th>
              <th className="th">{m('updated')}</th>
              <th className="th" />
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id} className={picked.has(row.id) ? 'bg-accent/40' : undefined}>
                <td className="td w-8">
                  <input type="checkbox" aria-label={`${t('select')} ${row.id.slice(0, 8)}`} checked={picked.has(row.id)} onChange={() => toggle(row.id)} />
                </td>
                <td className="td">
                  <TypeTag type={row.type} />
                </td>
                <td className="td h-auto max-w-[36rem] py-2">
                  <div className="text-[13px] leading-snug">
                    <MemoryLink id={row.id}>
                      <MemoryText>{row.text}</MemoryText>
                    </MemoryLink>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <StateChips memory={row} />
                  </div>
                </td>
                <td className="td whitespace-nowrap">
                  <ScopeCell memory={row} />
                </td>
                <td className="td mono text-right text-xs">{row.confidence.toFixed(2)}</td>
                <td className="td mono text-right text-xs">{row.count}×</td>
                <td className="td whitespace-nowrap text-muted-foreground">
                  <Ago iso={row.updatedAt} nowMs={data.nowMs} />
                </td>
                <td className="td text-right whitespace-nowrap">
                  <MemoryActions memory={row} runner={runner} compact />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Pager({ data }: { data: MemoryListData }) {
  const t = useT();
  const pathname = usePathname();
  const params = useSearchParams();
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  if (pages <= 1) return null;
  const href = (page: number) => {
    const next = new URLSearchParams(params.toString());
    next.set('page', String(page));
    return `${pathname}?${next.toString()}`;
  };
  return (
    <nav className="flex items-center justify-between text-[13px]" aria-label="Pages">
      {data.page > 1 ? (
        <Button render={<Link href={href(data.page - 1)} scroll={false} />} nativeButton={false} variant="secondary">
          {t('prev')}
        </Button>
      ) : (
        <span />
      )}
      <span className="text-muted-foreground">
        {data.page} {t('of')} {pages}
      </span>
      {data.page < pages ? (
        <Button render={<Link href={href(data.page + 1)} scroll={false} />} nativeButton={false} variant="secondary">
          {t('next')}
        </Button>
      ) : (
        <span />
      )}
    </nav>
  );
}

function GraphTab({ graph }: { graph: GraphTabData | null }) {
  const t = useT();
  const runner = useRunner();
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-3 p-4">
        <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{t('scanHint')}</p>
        <Button type="button" variant="default" disabled={runner.pending} onClick={() => runner.run(() => scanGraphAction())}>
          <Icon n="refresh" />
          {t('scan')}
        </Button>
        <RunnerMessage runner={runner} />
      </div>
      {!graph || graph.repos.length === 0 ? (
        <p className="card px-4 py-6 text-center text-[13px] text-muted-foreground">{t('noGraph')}</p>
      ) : (
        <>
          <div className="card overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">{t('repo')}</th>
                  <th className="th">{t('entities')}</th>
                  <th className="th">{t('profile')}</th>
                </tr>
              </thead>
              <tbody>
                {graph.repos.map((row) => (
                  <tr key={row.workspace}>
                    <td className="td mono align-top text-xs">
                      <Link className="hover:underline" href={`/workspaces/${encodeURIComponent(row.workspace)}?tab=memory`}>
                        <R kind="repo">{row.workspace}</R>
                      </Link>
                    </td>
                    <td className="td h-auto py-2 align-top text-xs text-muted-foreground">
                      {Object.entries(row.kinds)
                        .map(([kind, n]) => `${n} ${kind}`)
                        .join(' · ')}
                    </td>
                    <td className="td h-auto py-2 align-top">
                      {row.profile ? (
                        <pre className="mono max-w-[48rem] text-xs whitespace-pre-wrap">
                          <MemoryText>{row.profile}</MemoryText>
                        </pre>
                      ) : (
                        '—'
                      )}
                      {row.manual ? <Tag className="mt-1">{t('manual')}</Tag> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {graph.links.length > 0 ? (
            <section className="card overflow-hidden" aria-labelledby="g-shared">
              <div className="border-b px-4 py-3">
                <h2 id="g-shared" className="text-[15px] font-semibold">
                  {t('shared')}{' '}
                  <span className="mono text-xs font-normal text-muted-foreground">
                    {graph.edges} {t('edges')}
                  </span>
                </h2>
              </div>
              <ul className="max-h-72 divide-y overflow-auto text-[13px]">
                {graph.links.map((link, index) => (
                  <li key={index} className="flex gap-3 px-4 py-1.5">
                    <Tag>{link.kind.replace('shares_', '')}</Tag>
                    <span className="mono text-xs">{link.src}</span>
                    <span className="mono text-xs text-muted-foreground">
                      <R kind="repo">{link.dst}</R>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

export function RecallTable({ rows, nowMs }: { rows: RecallLogRow[]; nowMs: number }) {
  const t = useT();
  if (rows.length === 0) return <p className="card px-4 py-6 text-center text-[13px] text-muted-foreground">{t('noRecalls')}</p>;
  return (
    <div className="card overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className="th">{t('when')}</th>
            <th className="th">{t('path')}</th>
            <th className="th">{t('rank')}</th>
            <th className="th">{t('score')}</th>
            <th className="th">{t('session')}</th>
            <th className="th">Memory</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="td whitespace-nowrap text-muted-foreground">
                <Ago iso={row.createdAt} nowMs={nowMs} />
              </td>
              <td className="td mono text-xs">{row.path}</td>
              <td className="td mono text-xs">{row.rank ?? '—'}</td>
              <td className="td mono text-xs">{row.score === null ? '—' : row.score.toFixed(2)}</td>
              <td className="td mono text-xs">
                {row.sessionId ? (
                  <Link className="hover:underline" href={`/sessions/${encodeURIComponent(row.sessionId)}`}>
                    {row.sessionId.slice(0, 8)}
                  </Link>
                ) : (
                  '—'
                )}
              </td>
              <td className="td max-w-[32rem] truncate">
                <MemoryLink id={row.memoryId}>
                  <MemoryText>{row.text}</MemoryText>
                </MemoryLink>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MemoryView({ data }: { data: MemoryListData }) {
  const t = useT();
  const m = useMT();
  const purge = useRunner();
  const [adding, setAdding] = useState(false);
  const [tools, setTools] = useState(false);
  const filtered = Object.values(data.filters).some(Boolean);
  const listTab = data.tab !== 'graph' && data.tab !== 'recalls';
  return (
    <div data-page="memory" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{m('title')}</h1>
          <p className="max-w-3xl text-[13px] text-muted-foreground">{m('hint')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" aria-expanded={tools} onClick={() => setTools(!tools)}>
            <Icon n="download" />
            {t('tools')}
          </Button>
          <Button type="button" variant="default" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <Icon n="plus" />
            {t('add')}
          </Button>
        </div>
      </div>
      {adding ? <AddForm data={data} onDone={() => setAdding(false)} /> : null}
      {tools ? (
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <ImportPanel repos={data.allRepos} />
          <ExportPanel repos={data.allRepos} />
        </div>
      ) : null}
      <div className="flex gap-6 border-b" role="tablist" aria-label={m('title')}>
        {MEMORY_TABS.map((tab) => {
          const count = tabCount(tab, data);
          return (
            <Link key={tab} role="tab" className="tab" href={`/memory?tab=${tab}`} aria-selected={tab === data.tab} scroll={false}>
              {m(TAB_LABEL[tab])}
              {count ? <Tag>{count}</Tag> : null}
            </Link>
          );
        })}
      </div>
      <section className="space-y-3" role="tabpanel">
        {data.tab === 'graph' ? <GraphTab graph={data.graph} /> : null}
        {data.tab === 'recalls' ? (
          <>
            <FilterBar data={data} />
            <RecallTable rows={data.recalls} nowMs={data.nowMs} />
          </>
        ) : null}
        {listTab ? (
          <>
            <FilterBar data={data} />
            {data.tab === 'review' && data.proposedDeletes > 0 ? (
              <p className="text-[13px] text-muted-foreground">{t('proposed').replace('{n}', String(data.proposedDeletes))}</p>
            ) : null}
            {data.tab === 'review' ? <ReviewPanel conflicts={data.conflicts} stale={data.stale} nowMs={data.nowMs} hasRows={data.rows.length > 0} /> : null}
            {data.rows.length === 0 ? (
              data.tab === 'review' && (data.conflicts.length > 0 || data.stale.length > 0) ? null : (
                <p className="card px-4 py-6 text-center text-[13px] text-muted-foreground">
                  {filtered ? t('emptyFilter') : data.tab === 'review' ? t('emptyReview') : t('empty')}
                </p>
              )
            ) : (
              <MemoryTable key={`${data.tab}-${data.page}-${data.rows.map((row) => row.id).join('')}`} data={data} />
            )}
            <Pager data={data} />
            {data.tab === 'archive' ? (
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span>{t('purgeHint')}</span>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={purge.pending}
                  onClick={() => window.confirm(m('confirmDelete')) && purge.run(() => purgeMemoryAction())}
                >
                  {t('purge')}
                </Button>
                <RunnerMessage runner={purge} />
              </div>
            ) : null}
          </>
        ) : null}
      </section>
    </div>
  );
}
