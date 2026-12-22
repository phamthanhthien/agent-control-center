import { AppLink as Link } from '@/components/common/AppLink';
import { usePathname, useAppRouter as useRouter, useSearchParams } from '@/hooks/useAppRouter';
import { useCallback, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { Tag } from '@/components/ui/tag';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { HoverText } from '@/components/common/HoverText';
import { SectionMotion, TabIndicator } from '@/components/common/SectionMotion';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { MorphStateIcon } from '@/components/common/MorphStateIcon';
import { R } from '@/components/common/Redact';
import { addMemoryAction, memoryBulkAction, purgeMemoryAction, type BulkOp } from '@/features/memory/lib/actions';
import type { GraphTabData, MemoryListData } from '@/services/api/types';
import { MEMORY_TABS, type MemoryTab } from '@/features/memory/lib/memory-shared';
import { useLocale, usePrefsState } from '@/hooks/usePrefs';
import { Ago } from '@/components/common/RepoCommon';
import { useEnabledAgents } from '@/components/layout/EnabledAgents';
import { useT as useShellT } from '@/hooks/useT';
import { ExportPanel, ImportPanel } from './MemoryImport';
import { GraphPanel } from './MemoryGraph';
import { ReviewPanel } from './MemoryReview';
import { LlmReview } from './MemoryLlmReview';
import {
  MEMORY_TYPES,
  MemoryActions,
  MemoryFields,
  RunnerMessage,
  ScopeCell,
  StateChips,
  TypeTag,
  useMT,
  useRunner,
  type MKey,
  type MemoryType,
} from './MemoryParts';
import { MemoryLink, MemoryText } from '@/components/common/MemoryText';
import type { RecallLogRow } from '@/services/api/types';
import { SeenRecalledCell, UsedByAgents } from './MemoryUsage';

type Pair = { en: string; vi: string };

const T = {
  search: { en: 'Search memories', vi: 'Tìm trong trí nhớ' },
  recalled: { en: 'Recalled', vi: 'Được nạp' },
  repo: { en: 'Repo', vi: 'Repo' },
  anyRepo: { en: 'All repos', vi: 'Mọi repo' },
  anyScope: { en: 'Any scope', vi: 'Mọi phạm vi' },
  anyType: { en: 'Any type', vi: 'Mọi loại' },
  anyStatus: { en: 'Any status', vi: 'Mọi trạng thái' },
  anySource: { en: 'Any source', vi: 'Mọi nguồn' },
  anyTool: { en: 'Any tool', vi: 'Mọi tool' },
  since: { en: 'Since', vi: 'Từ ngày' },
  pinnedOnly: { en: 'Pinned only', vi: 'Chỉ mục ghim' },
  showUnassigned: { en: 'Show unassigned', vi: 'Hiện mục chưa gán repo' },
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
  actions: { en: 'Actions', vi: 'Thao tác' },
  select: { en: 'Select', vi: 'Chọn' },
  prev: { en: 'Previous', vi: 'Trước' },
  next: { en: 'Next', vi: 'Sau' },
  of: { en: 'of', vi: 'trên' },
  purge: { en: 'Purge forgotten now', vi: 'Dọn mục đã quên ngay' },
  purgeHint: { en: 'Forgotten memories are purged after 30 days.', vi: 'Mục đã quên bị xoá sau 30 ngày.' },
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

/** Page copy in the current language. Stable per language, so table columns can memoize on it. */
function useT() {
  const lang = useLocale();
  return useCallback((k: TKey) => T[k][lang] ?? T[k].en, [lang]);
}

const STATUSES = ['active', 'pending', 'archived', 'superseded', 'forgotten'] as const;
const METHODS = ['user', 'agent', 'auto-rule', 'llm', 'import', 'home'] as const;
/** The Memory tab row: the list tabs, plus Settings, which is its own page (`/memory/settings`). */
export function MemoryTabRow({ active, count }: { active: MemoryTab | 'settings'; count?: (tab: MemoryTab) => number | null }) {
  const m = useMT();
  const v = useShellT();
  return (
    <div className="flex gap-6 border-b" role="tablist" aria-label={m('title')}>
      {MEMORY_TABS.map((tab) => {
        const n = count?.(tab);
        return (
          <Link key={tab} role="tab" className="tab" data-motion="" href={`/memory?tab=${tab}`} aria-selected={tab === active} scroll={false}>
            {m(TAB_LABEL[tab])}
            {n ? <Tag>{n}</Tag> : null}
            {tab === active ? <TabIndicator layoutId="memory-tabs" /> : null}
          </Link>
        );
      })}
      <Link role="tab" className="tab" data-motion="" href="/memory/settings" aria-selected={active === 'settings'} scroll={false}>
        <Icon n="settings" />
        {v('tab_settings')}
        {active === 'settings' ? <TabIndicator layoutId="memory-tabs" /> : null}
      </Link>
    </div>
  );
}
const TAB_LABEL: Record<MemoryTab, MKey> = { all: 'tab.all', review: 'tab.review', archive: 'tab.archive', graph: 'tab.graph', recalls: 'tab.recalls' };

function tabCount(tab: MemoryTab, data: MemoryListData): number | null {
  if (tab === 'all') return data.counts.all;
  if (tab === 'review') return data.counts.review + data.counts.pairs + data.promotions.length;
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
  // The tool filter lists the tools that are switched on. Memories of a tool switched off later stay in the list.
  const enabledAgents = useEnabledAgents();
  const toolOptions = data.tools.filter((x) => enabledAgents.has(x) || x === f.tool);
  const active = Object.values(f).some(Boolean);
  const sel = (id: string, label: string, key: string, value: string, any: string, items: [string, string][]) => (
    <>
      <Label className="sr-only" htmlFor={id}>
        {label}
      </Label>
      <FormSelect
        id={id}
        value={value}
        onValueChange={(v) => set(key, v || null)}
        allowEmpty
        emptyLabel={any}
        aria-label={label}
        options={items.map(([v, l]) => ({ value: v, label: l }))}
      />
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
        MEMORY_TYPES.map((x) => [x, x])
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
      {toolOptions.length
        ? sel(
            'f-tool',
            'tool',
            'tool',
            f.tool,
            t('anyTool'),
            toolOptions.map((x) => [x, x])
          )
        : null}
      <Label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        {t('since')}
        <Input type="date" value={f.since} onChange={(e) => set('since', e.target.value || null)} />
      </Label>
      <Label className="inline-flex items-center gap-1.5 text-[13px]">
        <Checkbox checked={f.pinned === '1'} onCheckedChange={(checked) => set('pinned', checked === true ? '1' : null)} />
        {t('pinnedOnly')}
      </Label>
      <Label className="inline-flex items-center gap-1.5 text-[13px]">
        <Checkbox checked={f.unassigned === '1'} onCheckedChange={(checked) => set('unassigned', checked === true ? '1' : null)} />
        {t('showUnassigned')}
      </Label>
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
  const [type, setType] = useState<MemoryType>('fact');
  const [scope, setScope] = useState<'global' | 'repo'>('global');
  const [workspace, setWorkspace] = useState(data.filters.repo);
  const [pending, setPending] = useState(false);
  const needRepo = scope === 'repo' && !workspace;
  return (
    <Card
      size="flat"
      render={<form />}
      className="space-y-3 p-4"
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
      <Label className="block space-y-1 text-xs">
        <span className="text-muted-foreground">{t('addText')}</span>
        <Textarea className="h-20" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} required />
        <span className="mono text-muted-foreground">{text.length}/300</span>
      </Label>
      <MemoryFields
        type={type}
        onTypeChange={(v) => setType(v as MemoryType)}
        scope={scope}
        onScopeChange={setScope}
        workspace={workspace}
        onWorkspaceChange={setWorkspace}
        repos={data.allRepos}
        scopeGlobalLabel={t('global')}
        scopeRepoLabel={t('thisRepo')}
        typeLabels={(x) => m(`type.${x}` as MKey)}
        repoRequired={scope === 'repo'}
        trailing={
          <>
            <Label className="inline-flex items-center gap-1.5 text-[13px]">
              <Checkbox checked={pending} onCheckedChange={(checked) => setPending(checked === true)} />
              {t('pending')}
            </Label>
            <Button type="submit" variant="default" disabled={runner.pending || !text.trim() || needRepo}>
              {t('save')}
            </Button>
            <Button type="button" variant="ghost" onClick={onDone}>
              {t('cancel')}
            </Button>
            <RunnerMessage runner={runner} />
          </>
        }
      />
    </Card>
  );
}

/** Memory text clamped to two lines; the full text is the tooltip and the link opens the detail page. */
function MemoryTextCell({ id, text }: { id: string; text: string }) {
  const [{ redact }] = usePrefsState();
  return (
    <div className="min-w-0 flex-1 text-[13px] leading-snug" title={redact ? undefined : text}>
      <MemoryLink id={id} className="line-clamp-2 break-words">
        <MemoryText>{text}</MemoryText>
      </MemoryLink>
    </div>
  );
}

type MemoryListRow = MemoryListData['rows'][number];

function MemoryTable({ data }: { data: MemoryListData }) {
  const t = useT();
  const m = useMT();
  const runner = useRunner();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const bulk = (op: BulkOp, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    runner.run(
      () => memoryBulkAction(op, [...picked]),
      (result) => result.ok && setPicked(new Set())
    );
  };
  const archived = data.tab === 'archive';
  const { usage, nowMs } = data;
  const columns = useMemo<DataTableColumnDef<MemoryListRow>[]>(
    () => [
      {
        id: 'type',
        accessorFn: (row) => row.type,
        header: ({ column }) => <DataTableColumnHeader column={column}>{m('type')}</DataTableColumnHeader>,
        cell: ({ row }) => <TypeTag type={row.original.type} />,
        meta: { label: m('type'), className: 'w-[6.5rem]', cellClassName: 'h-12' },
      },
      {
        id: 'text',
        enableSorting: false,
        header: m('text'),
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <MemoryTextCell id={row.original.id} text={row.original.text} />
            <span className="flex shrink-0 items-center gap-1 max-xl:hidden">
              <StateChips memory={row.original} max={1} />
            </span>
            <span className="flex shrink-0 items-center gap-1 xl:hidden">
              <StateChips memory={row.original} max={1} iconOnly />
            </span>
          </div>
        ),
        meta: { label: m('text'), cellClassName: 'h-12 py-1' },
      },
      {
        id: 'where',
        enableSorting: false,
        header: m('where'),
        cell: ({ row }) => <ScopeCell memory={row.original} compact />,
        meta: { label: m('where'), className: 'w-[6.5rem] max-xl:hidden', cellClassName: 'h-12' },
      },
      {
        id: 'confidence',
        accessorFn: (row) => row.confidence,
        header: ({ column }) => <DataTableColumnHeader column={column}>{m('confidence')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.confidence.toFixed(2),
        meta: { label: m('confidence'), className: 'w-[5.25rem]', cellClassName: 'mono h-12 text-xs tabular-nums', align: 'right' },
      },
      {
        id: 'seen',
        enableSorting: false,
        header: () => (
          <>
            {m('seen')} / {t('recalled')}
          </>
        ),
        cell: ({ row }) => <SeenRecalledCell seen={row.original.count} usage={usage[row.original.id]} nowMs={nowMs} />,
        meta: { label: m('seen'), className: 'w-32', cellClassName: 'h-12', align: 'right' },
      },
      {
        id: 'updated',
        accessorFn: (row) => row.updatedAt,
        sortDescFirst: true,
        header: ({ column }) => <DataTableColumnHeader column={column}>{m('updated')}</DataTableColumnHeader>,
        cell: ({ row }) => <Ago iso={row.original.updatedAt} nowMs={nowMs} />,
        meta: {
          label: m('updated'),
          className: 'w-[5.75rem]',
          cellClassName: 'h-12 text-xs whitespace-nowrap text-muted-foreground tabular-nums',
          align: 'right',
        },
      },
      {
        id: 'actions',
        enableSorting: false,
        enableHiding: false,
        header: () => <span className="sr-only">{t('actions')}</span>,
        cell: ({ row }) => <MemoryActions memory={row.original} runner={runner} compact reveal />,
        meta: { label: t('actions'), className: 'w-[4.5rem]', cellClassName: 'h-12 px-2', align: 'right' },
      },
    ],
    [t, m, runner, usage, nowMs]
  );
  const selection = useMemo(
    () => ({
      selected: picked,
      onChange: setPicked,
      rowLabel: (row: MemoryListRow) => `${t('select')} ${row.id.slice(0, 8)}`,
      allLabel: t('selectAll'),
    }),
    [picked, t]
  );
  return (
    <Card size="flat" className="overflow-hidden">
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
      {/* The header stays under the toolbar while the body scrolls inside its card. */}
      <DataTable
        columns={columns}
        data={data.rows}
        getRowId={(row) => row.id}
        selection={selection}
        density="compact"
        stickyHeader
        containerClassName="max-h-[min(72vh,56rem)] overflow-y-auto"
        rowClassName="group/row h-12"
      />
    </Card>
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

type GraphRepoRow = GraphTabData['repos'][number];

function GraphTab({ graph, repo }: { graph: GraphTabData | null; repo: string }) {
  const t = useT();
  const repoColumns = useMemo<DataTableColumnDef<GraphRepoRow>[]>(
    () => [
      {
        id: 'repo',
        accessorFn: (row) => row.workspace,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('repo')}</DataTableColumnHeader>,
        cell: ({ row }) => (
          <Link className="hover:underline" href={`/workspaces/${encodeURIComponent(row.original.workspace)}?tab=memory`}>
            <R kind="repo">{row.original.workspace}</R>
          </Link>
        ),
        meta: { label: t('repo'), cellClassName: 'mono align-top text-xs' },
      },
      {
        id: 'entities',
        enableSorting: false,
        header: t('entities'),
        cell: ({ row }) =>
          Object.entries(row.original.kinds)
            .map(([kind, n]) => `${n} ${kind}`)
            .join(' · '),
        meta: { label: t('entities'), cellClassName: 'h-auto py-2 align-top text-xs text-muted-foreground' },
      },
      {
        id: 'profile',
        enableSorting: false,
        header: t('profile'),
        cell: ({ row }) => (
          <>
            {row.original.profile ? (
              <pre className="mono max-w-[48rem] text-xs whitespace-pre-wrap">
                <MemoryText>{row.original.profile}</MemoryText>
              </pre>
            ) : (
              '—'
            )}
            {row.original.manual ? <Tag className="mt-1">{t('manual')}</Tag> : null}
          </>
        ),
        meta: { label: t('profile'), cellClassName: 'h-auto py-2 align-top' },
      },
    ],
    [t]
  );
  return (
    <div className="space-y-4">
      <GraphPanel map={graph?.map ?? { nodes: [], links: [], omitted: 0 }} repos={graph?.repos.map((row) => row.workspace) ?? []} repo={repo} scan urlRepo />
      {!graph || graph.repos.length === 0 ? null : (
        <>
          <Card size="flat">
            <DataTable columns={repoColumns} data={graph.repos} getRowId={(row) => row.workspace} layout="auto" density="compact" />
          </Card>
          {graph.links.length > 0 ? (
            <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="g-shared">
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
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}

export function RecallTable({ rows, nowMs }: { rows: RecallLogRow[]; nowMs: number }) {
  const t = useT();
  const columns = useMemo<DataTableColumnDef<RecallLogRow>[]>(
    () => [
      {
        id: 'when',
        accessorFn: (row) => row.createdAt,
        sortDescFirst: true,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('when')}</DataTableColumnHeader>,
        cell: ({ row }) => <Ago iso={row.original.createdAt} nowMs={nowMs} />,
        meta: { label: t('when'), className: 'w-[5.5rem]', cellClassName: 'h-12 text-xs whitespace-nowrap text-muted-foreground tabular-nums' },
      },
      {
        id: 'path',
        accessorFn: (row) => row.path,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('path')}</DataTableColumnHeader>,
        cell: ({ row }) => <HoverText tip={row.original.path}>{row.original.path}</HoverText>,
        meta: { label: t('path'), className: 'w-[8.5rem] max-lg:w-[7rem]', cellClassName: 'mono h-12 text-xs' },
      },
      {
        id: 'rank',
        accessorFn: (row) => row.rank ?? undefined,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('rank')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.rank ?? '—',
        meta: { label: t('rank'), className: 'w-12', cellClassName: 'mono h-12 text-xs tabular-nums', align: 'right' },
      },
      {
        id: 'score',
        accessorFn: (row) => row.score ?? undefined,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('score')}</DataTableColumnHeader>,
        cell: ({ row }) => (row.original.score === null ? '—' : row.original.score.toFixed(2)),
        meta: { label: t('score'), className: 'w-[5.25rem]', cellClassName: 'mono h-12 text-xs tabular-nums', align: 'right' },
      },
      {
        id: 'session',
        enableSorting: false,
        header: t('session'),
        cell: ({ row }) =>
          row.original.sessionId ? (
            <Link className="hover:underline" href={`/sessions/${encodeURIComponent(row.original.sessionId)}`}>
              {row.original.sessionId.slice(0, 8)}
            </Link>
          ) : (
            '—'
          ),
        meta: { label: t('session'), className: 'w-[5.5rem]', cellClassName: 'mono h-12 text-xs' },
      },
      {
        id: 'memory',
        enableSorting: false,
        header: 'Memory',
        cell: ({ row }) => <MemoryTextCell id={row.original.memoryId} text={row.original.text} />,
        meta: { label: 'Memory', cellClassName: 'h-12 py-1' },
      },
    ],
    [t, nowMs]
  );
  if (rows.length === 0)
    return (
      <Card size="flat" render={<p />} className="px-4 py-6 text-center text-[13px] text-muted-foreground">
        {t('noRecalls')}
      </Card>
    );
  return (
    <Card size="flat">
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(row) => String(row.id)}
        density="compact"
        stickyHeader
        containerClassName="max-h-[min(72vh,56rem)] overflow-y-auto"
        rowClassName="h-12"
      />
    </Card>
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
      <SectionMotion index={0} className="flex flex-wrap items-end justify-between gap-3">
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
            <MorphStateIcon off="plus" on="minus" state={adding} />
            {t('add')}
          </Button>
        </div>
      </SectionMotion>
      {/* `contents` keeps the root out of the space-y rhythm; each panel carries its own bottom gap and animates it. */}
      <Collapsible open={adding} onOpenChange={setAdding} className="contents">
        <CollapsibleContent>
          <div className="pb-4">
            <AddForm data={data} onDone={() => setAdding(false)} />
          </div>
        </CollapsibleContent>
      </Collapsible>
      <Collapsible open={tools} onOpenChange={setTools} className="contents">
        <CollapsibleContent>
          <div className="grid gap-4 pb-4 lg:grid-cols-[2fr_1fr]">
            <ImportPanel repos={data.allRepos} />
            <ExportPanel repos={data.allRepos} />
          </div>
        </CollapsibleContent>
      </Collapsible>
      <SectionMotion index={1}>
        <MemoryTabRow active={data.tab} count={(tab) => tabCount(tab, data)} />
      </SectionMotion>
      <SectionMotion as="section" index={2} className="space-y-3" role="tabpanel">
        {data.tab === 'graph' ? <GraphTab graph={data.graph} repo={data.filters.repo} /> : null}
        {data.tab === 'recalls' ? (
          <>
            <FilterBar data={data} />
            <UsedByAgents recalled={data.used.recalled} neverRecalled={data.used.neverRecalled} nowMs={data.nowMs} />
            <RecallTable rows={data.recalls} nowMs={data.nowMs} />
          </>
        ) : null}
        {listTab ? (
          <>
            <FilterBar data={data} />
            {data.tab === 'review' && data.proposedDeletes > 0 ? (
              <p className="text-[13px] text-muted-foreground">{t('proposed').replace('{n}', String(data.proposedDeletes))}</p>
            ) : null}
            {data.tab === 'review' ? (
              <ReviewPanel
                conflicts={data.conflicts}
                stale={data.stale}
                promotions={data.promotions}
                promoted={data.promoted}
                nowMs={data.nowMs}
                hasRows={data.rows.length > 0}
              />
            ) : null}
            {data.tab === 'review' && (data.rows.length > 0 || data.review.tag) ? (
              <LlmReview data={data} />
            ) : data.rows.length === 0 ? (
              data.tab === 'review' && (data.conflicts.length > 0 || data.stale.length > 0 || data.promotions.length > 0 || data.promoted.length > 0) ? null : (
                <Card size="flat" render={<p />} className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                  {filtered ? t('emptyFilter') : data.tab === 'review' ? t('emptyReview') : t('empty')}
                </Card>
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
      </SectionMotion>
    </div>
  );
}
