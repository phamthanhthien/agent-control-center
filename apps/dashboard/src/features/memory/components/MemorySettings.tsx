import { AppLink as Link } from '@/components/common/AppLink';
import { useCallback, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { UsageMeter } from '@/components/ui/usage-meter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion } from '@/components/common/SectionMotion';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { StatusBadge, type StatusKind } from '@/components/common/StatusBadge';
import { StatusSwitch } from '@/components/common/StatusSwitch';
import { R } from '@/components/common/Redact';
import { Ago } from '@/components/common/RepoCommon';
import {
  setAutoReviewAction,
  setConfirmedOnlyAction,
  setMemoryLimitAction,
  setMemoryLlmAction,
  setMemorySwitchAction,
  setReviewLimitAction,
  setVectorsAction,
} from '@/features/memory/lib/actions';
import type { MemorySettingsData } from '@/services/api/types';
import { useLocale } from '@/hooks/usePrefs';
import { MemoryDoctorCard } from './MemoryDoctor';
import { MemoryTabRow } from './MemoryView';
import { RunnerMessage, useRunner } from './MemoryParts';
import { useEnabledAgents } from '@/components/layout/EnabledAgents';
import { UnassignedPanel } from './MemoryUnassigned';

/* Settings → Memory: which CLI reads sessions for each repo, the daily limits, and the extraction log. */

type Pair = { en: string; vi: string };

const T = {
  title: { en: 'Memory', vi: 'Trí nhớ' },
  sub: {
    en: 'How ACC turns sessions into memories. Rules always run. The LLM step uses the CLI of the tool that made the session (Kiro or Cursor), reads a redacted excerpt of at most 8 KB, and stays under a daily limit per tool.',
    vi: 'Cách ACC biến phiên thành trí nhớ. Tầng luật luôn chạy. Tầng LLM dùng CLI của tool đã tạo phiên (Kiro hoặc Cursor), chỉ đọc đoạn trích đã che secret tối đa 8 KB, và có hạn mức mỗi ngày cho từng tool.',
  },
  extraction: { en: 'LLM extraction', vi: 'Rút trích bằng LLM' },
  provider: { en: 'Which CLI reads the sessions', vi: 'CLI nào đọc phiên' },
  providerHint: {
    en: 'Automatic follows the tool of each session. Pick one to use it for everything (for example when the other tool is low on credit), or rules only.',
    vi: 'Tự động là dùng CLI của tool tạo phiên. Chọn một tool để dùng cho tất cả (ví dụ khi tool kia sắp hết credit), hoặc chỉ dùng luật.',
  },
  auto: { en: 'Automatic (tool of the session)', vi: 'Tự động (tool của phiên)' },
  kiro: { en: 'Kiro CLI', vi: 'Kiro CLI' },
  cursor: { en: 'Cursor CLI', vi: 'Cursor CLI' },
  off: { en: 'Rules only (no LLM)', vi: 'Chỉ dùng luật (không LLM)' },
  inherit: { en: 'Same as all repos', vi: 'Giống mọi repo' },
  limit: { en: 'Calls per tool per day', vi: 'Số lần gọi mỗi tool mỗi ngày' },
  limitHint: {
    en: 'Each call costs about 3 to 4K tokens of that tool’s credit.',
    vi: 'Mỗi lần tốn khoảng 3–4K token credit của tool đó.',
  },
  autoReview: { en: 'Automatic review of pending memories', vi: 'Tự duyệt các mục chờ' },
  autoReviewHint: {
    en: 'In the background, the CLI tags pending memories as keep, merge, rewrite or reject. Tag only stores the tags and leaves every memory pending for you. Tag and apply also acts on them: keep approves, reject archives (never deletes), rewrite applies the new text and approves, merge folds the memory into its target. It never writes rules or skills.',
    vi: 'Chạy nền: CLI gắn thẻ giữ, gộp, viết lại hoặc bỏ cho các mục chờ. “Chỉ gắn thẻ” lưu thẻ và để mọi mục vẫn chờ bạn. “Gắn thẻ và áp dụng” làm theo thẻ: giữ thì duyệt, bỏ thì lưu trữ (không xoá), viết lại thì áp dụng câu mới rồi duyệt, gộp thì gộp vào mục đích. Không bao giờ viết rule hay skill.',
  },
  autoReviewOff: { en: 'Off', vi: 'Tắt' },
  autoReviewTag: { en: 'Tag only', vi: 'Chỉ gắn thẻ' },
  autoReviewApply: { en: 'Tag and apply', vi: 'Gắn thẻ và áp dụng' },
  reviewLimit: { en: 'Review calls per tool per day', vi: 'Số lần duyệt mỗi tool mỗi ngày' },
  reviewLimitHint: {
    en: 'Counts review calls only. The automatic pass also stops when the daily limit above is used up, so it never starves extraction.',
    vi: 'Chỉ tính các lần duyệt. Lượt tự duyệt cũng dừng khi hết hạn mức ngày ở trên, nên không lấn phần rút trích.',
  },
  reviewToday: { en: 'Review today', vi: 'Duyệt hôm nay' },
  save: { en: 'Save', vi: 'Lưu' },
  today: { en: 'Today', vi: 'Hôm nay' },
  of: { en: 'of', vi: 'trên' },
  perRepo: { en: 'Per repo', vi: 'Theo repo' },
  repo: { en: 'Repo', vi: 'Repo' },
  memoryOn: { en: 'Memory', vi: 'Trí nhớ' },
  allRepos: { en: 'All repos', vi: 'Mọi repo' },
  log: { en: 'Extraction log', vi: 'Log rút trích' },
  logHint: {
    en: 'The last runs. A run reads the part of a session that is new since the last one. Runs with an error keep their place and are tried again later.',
    vi: 'Các lần chạy gần nhất. Mỗi lần đọc phần mới của phiên kể từ lần trước. Lần lỗi giữ nguyên vị trí và được thử lại sau.',
  },
  noRuns: {
    en: 'No extraction yet. It starts when a session ends, goes quiet or has run for an hour.',
    vi: 'Chưa có lần rút trích nào. Nó bắt đầu khi phiên kết thúc, im lặng hoặc đã chạy một giờ.',
  },
  when: { en: 'When', vi: 'Lúc' },
  step: { en: 'Step', vi: 'Bước' },
  status: { en: 'Status', vi: 'Trạng thái' },
  tool: { en: 'CLI', vi: 'CLI' },
  items: { en: 'Items', vi: 'Mục' },
  size: { en: 'Sent', vi: 'Đã gửi' },
  took: { en: 'Took', vi: 'Mất' },
  session: { en: 'Session', vi: 'Phiên' },
  trigger: { en: 'Trigger', vi: 'Lý do' },
  detail: { en: 'Detail', vi: 'Chi tiết' },
  waiting: { en: 'waiting in To review', vi: 'đang chờ ở Chờ duyệt' },
  budget: { en: 'Session-start block', vi: 'Khối nạp đầu phiên' },
  budgetHint: {
    en: 'What a new session is handed: the handoff (2 KB), the project profile (0.5 KB) and up to 8 memories (1.5 KB), 4 KB in all. It is computed ahead of time, so the hook only reads a file.',
    vi: 'Những gì phiên mới được nạp: bàn giao (2 KB), hồ sơ project (0,5 KB) và tối đa 8 mục trí nhớ (1,5 KB), tổng 4 KB. Khối này tính sẵn, nên hook chỉ đọc một file.',
  },
  budgetTotal: { en: 'Total', vi: 'Tổng' },
  budgetHandoff: { en: 'Handoff', vi: 'Bàn giao' },
  budgetProfile: { en: 'Profile', vi: 'Hồ sơ' },
  budgetMemory: { en: 'Memory', vi: 'Trí nhớ' },
  budgetEmpty: {
    en: 'No repo injects a block yet. Turn on Memory inject for a repo with `acc memory inject on`.',
    vi: 'Chưa repo nào nạp khối này. Bật bằng `acc memory inject on` cho repo.',
  },
  itemsShort: { en: 'items', vi: 'mục' },
  injectOff: { en: 'memory inject off', vi: 'nạp memory tắt' },
  handoffOff: { en: 'handoff inject off', vi: 'nạp bàn giao tắt' },
  confirmedOnly: { en: 'Only inject confirmed memories', vi: 'Chỉ nạp các mục đã xác nhận' },
  confirmedOnlyHint: {
    en: 'Session start, resume_context and memory_search leave out memories nobody confirmed yet, so agents get less wrong context. Pending memories stay in the To review tab. memory_search can still ask for them with includePending.',
    vi: 'Đầu phiên, resume_context và memory_search bỏ qua các mục chưa ai xác nhận, để agent nhận ít ngữ cảnh sai hơn. Mục chờ vẫn nằm ở tab Cần duyệt. memory_search vẫn lấy được chúng bằng includePending.',
  },
  hybrid: { en: 'Hybrid search', vi: 'Tìm kiếm lai' },
  hybridHint: {
    en: 'Adds search by meaning to word search, so a Vietnamese question finds an English memory. It uses a local model (multilingual-e5-small, about 135 MB, downloaded once) and runs only in the background and in memory_search, never in a hook. When the model or sqlite-vec is missing, search uses words only.',
    vi: 'Thêm tìm theo nghĩa vào tìm theo từ, nên câu hỏi tiếng Việt tìm được trí nhớ tiếng Anh. Dùng model chạy local (multilingual-e5-small, khoảng 135 MB, tải một lần), chỉ chạy nền và trong memory_search, không bao giờ trong hook. Khi thiếu model hoặc sqlite-vec, tìm kiếm chỉ dùng từ.',
  },
  hybridSwitch: { en: 'Use vectors in search', vi: 'Dùng vector khi tìm kiếm' },
  hybridState: { en: 'State', vi: 'Trạng thái' },
  hybridActive: { en: 'Active', vi: 'Đang dùng' },
  hybridOff: { en: 'Words only', vi: 'Chỉ dùng từ' },
  hybridModel: { en: 'Model', vi: 'Model' },
  hybridModelOn: { en: 'on disk', vi: 'đã có' },
  hybridModelOff: { en: 'not on disk', vi: 'chưa tải' },
  hybridExt: { en: 'sqlite-vec', vi: 'sqlite-vec' },
  hybridVectors: { en: 'Vectors', vi: 'Vector' },
  hybridWaiting: { en: 'waiting', vi: 'đang chờ' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;

/** Settings copy in the current language. Stable per language, so table columns can memoize on it. */
function useT() {
  const lang = useLocale();
  return useCallback((key: TKey) => T[key][lang] ?? T[key].en, [lang]);
}

const STATUS_KIND: Record<string, StatusKind> = { ok: 'synced', error: 'error', unavailable: 'drift', skipped: 'disabled' };
const STATUS_ICON: Record<string, 'check' | 'x' | 'alert' | 'minus'> = { ok: 'check', error: 'x', unavailable: 'alert', skipped: 'minus' };

/**
 * A control with its save message stacked below it, so the message never pushes the control onto
 * its own line in a settings row. `end` keeps the control on the right edge of the row.
 */
type Align = 'start' | 'end';
function stackClass(align: Align): string {
  return `inline-flex flex-col gap-1 ${align === 'end' ? 'items-end text-right' : 'items-start'}`;
}
function ProviderSelect({ workspace, value, withInherit, align = 'end' }: { workspace: string; value: string | null; withInherit: boolean; align?: Align }) {
  const t = useT();
  const runner = useRunner();
  const current = value ?? (withInherit ? 'inherit' : 'auto');
  // The LLM step runs through the CLI of Kiro or Cursor: offer the ones that are switched on, and the one already chosen.
  const agents = useEnabledAgents();
  const llm = (['kiro', 'cursor'] as const).filter((id) => agents.has(id) || id === value);
  return (
    <span className={stackClass(align)}>
      <FormSelect
        aria-label={`${t('provider')}: ${workspace === '*' ? t('allRepos') : workspace}`}
        value={current}
        disabled={runner.pending}
        onValueChange={(next) => {
          runner.run(() => setMemoryLlmAction(workspace, next === 'inherit' ? 'auto' : (next as 'auto' | 'kiro' | 'cursor' | 'off')));
        }}
        options={[
          ...(withInherit ? [{ value: 'inherit', label: t('inherit') }] : []),
          { value: 'auto', label: t('auto') },
          ...llm.map((id) => ({ value: id, label: t(id) })),
          { value: 'off', label: t('off') },
        ]}
      />
      <RunnerMessage runner={runner} />
    </span>
  );
}

function AutoReviewSelect({
  workspace,
  value,
  withInherit,
  align = 'end',
}: {
  workspace: string;
  value: 'off' | 'tag' | 'apply' | null;
  withInherit: boolean;
  align?: Align;
}) {
  const t = useT();
  const runner = useRunner();
  const current = value ?? (withInherit ? 'inherit' : 'off');
  return (
    <span className={stackClass(align)}>
      <FormSelect
        aria-label={`${t('autoReview')}: ${workspace === '*' ? t('allRepos') : workspace}`}
        value={current}
        disabled={runner.pending}
        onValueChange={(next) => {
          runner.run(() => setAutoReviewAction(workspace, next as 'inherit' | 'off' | 'tag' | 'apply'));
        }}
        options={[
          ...(withInherit ? [{ value: 'inherit', label: t('inherit') }] : []),
          { value: 'off', label: t('autoReviewOff') },
          { value: 'tag', label: t('autoReviewTag') },
          { value: 'apply', label: t('autoReviewApply') },
        ]}
      />
      <RunnerMessage runner={runner} />
    </span>
  );
}

function LimitInput({ workspace, value, align = 'end', kind = 'extract' }: { workspace: string; value: number; align?: Align; kind?: 'extract' | 'review' }) {
  const t = useT();
  const label = kind === 'review' ? t('reviewLimit') : t('limit');
  const runner = useRunner();
  const [draft, setDraft] = useState(String(value));
  const number = Number(draft);
  const valid = draft.trim() !== '' && Number.isInteger(number) && number >= 0 && number <= 500;
  return (
    <form
      className={stackClass(align)}
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) runner.run(() => (kind === 'review' ? setReviewLimitAction(workspace, number) : setMemoryLimitAction(workspace, number)));
      }}
    >
      <span className="inline-flex items-center gap-2">
        <Label className="sr-only" htmlFor={`${kind}-limit-${workspace}`}>
          {label}
        </Label>
        <Input
          id={`${kind}-limit-${workspace}`}
          className="w-20"
          inputMode="numeric"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-invalid={!valid}
        />
        <Button type="submit" variant="secondary" disabled={runner.pending || !valid || number === value}>
          {t('save')}
        </Button>
      </span>
      <RunnerMessage runner={runner} />
    </form>
  );
}

function RepoSwitch({ workspace, on }: { workspace: string; on: boolean }) {
  const runner = useRunner();
  return (
    <StatusSwitch
      checked={on}
      aria-label={`Memory for ${workspace}`}
      disabled={runner.pending}
      onCheckedChange={(next) => runner.run(() => setMemorySwitchAction(workspace, 'enabled', next))}
    />
  );
}

function ConfirmedOnlySwitch({ on }: { on: boolean }) {
  const runner = useRunner();
  return (
    <span className={stackClass('end')}>
      <StatusSwitch
        checked={on}
        aria-label={T.confirmedOnly.en}
        disabled={runner.pending}
        onCheckedChange={(next) => runner.run(() => setConfirmedOnlyAction(next))}
      />
      <RunnerMessage runner={runner} />
    </span>
  );
}

function HybridSwitch({ on }: { on: boolean }) {
  const runner = useRunner();
  return (
    <span className={stackClass('end')}>
      <StatusSwitch checked={on} aria-label="Hybrid search" disabled={runner.pending} onCheckedChange={(next) => runner.run(() => setVectorsAction(next))} />
      <RunnerMessage runner={runner} />
    </span>
  );
}

function HybridCard({ vectors }: { vectors: NonNullable<MemorySettingsData['doctor']>['vectors'] }) {
  const t = useT();
  if (!vectors) return null;
  const mb = (vectors.modelBytes / 1e6).toFixed(0);
  return (
    <Card aria-labelledby="h-mem-hybrid" data-slot="hybrid-search">
      <CardHeader className="border-b">
        <CardTitle>
          <h2 id="h-mem-hybrid" className="text-[15px] font-semibold">
            {t('hybrid')}
          </h2>
        </CardTitle>
        <CardDescription>{t('hybridHint')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-[13px] font-medium">{t('hybridSwitch')}</p>
          <HybridSwitch on={vectors.enabled} />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
          <dt className="text-muted-foreground">{t('hybridState')}</dt>
          <dd>
            <Badge variant={vectors.active ? 'secondary' : 'outline'}>{vectors.active ? t('hybridActive') : t('hybridOff')}</Badge>
            {vectors.reason ? <span className="ml-2 text-xs text-muted-foreground">{vectors.reason}</span> : null}
          </dd>
          <dt className="text-muted-foreground">{t('hybridModel')}</dt>
          <dd className="mono text-xs">
            {vectors.model} · {vectors.modelPresent ? `${t('hybridModelOn')} (${mb} MB)` : t('hybridModelOff')}
          </dd>
          <dt className="text-muted-foreground">{t('hybridExt')}</dt>
          <dd className="mono text-xs">{vectors.extension ? vectors.extensionVersion : (vectors.extensionError ?? '—')}</dd>
          <dt className="text-muted-foreground">{t('hybridVectors')}</dt>
          <dd className="mono text-xs">
            {vectors.vectors} · {vectors.pending} {t('hybridWaiting')}
            {vectors.lastError ? ` · ${vectors.lastError}` : ''}
          </dd>
        </dl>
      </CardContent>
    </Card>
  );
}

function kb(bytes: number | null): string {
  return bytes === null ? '—' : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

function seconds(ms: number | null): string {
  return ms === null ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

type RepoSettingsRow = MemorySettingsData['repos'][number];
type RunRow = MemorySettingsData['runs'][number];

/** Per-repo switches and limits: one row per repo, each cell a control that saves on its own. */
function RepoSettingsTable({ repos }: { repos: RepoSettingsRow[] }) {
  const t = useT();
  const columns = useMemo<DataTableColumnDef<RepoSettingsRow>[]>(
    () => [
      {
        id: 'repo',
        accessorFn: (repo) => repo.workspaceId,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('repo')}</DataTableColumnHeader>,
        cell: ({ row }) => <R kind="repo">{row.original.workspaceId}</R>,
        meta: { label: t('repo'), cellClassName: 'mono text-[13px]' },
      },
      {
        id: 'enabled',
        enableSorting: false,
        header: t('memoryOn'),
        cell: ({ row }) => <RepoSwitch workspace={row.original.workspaceId} on={row.original.enabled} />,
        meta: { label: t('memoryOn') },
      },
      {
        id: 'provider',
        enableSorting: false,
        header: t('provider'),
        cell: ({ row }) => <ProviderSelect workspace={row.original.workspaceId} value={row.original.llmProvider} withInherit align="start" />,
        meta: { label: t('provider') },
      },
      {
        id: 'limit',
        enableSorting: false,
        header: t('limit'),
        cell: ({ row }) => <LimitInput workspace={row.original.workspaceId} value={row.original.dailyLlmLimit} align="start" />,
        meta: { label: t('limit') },
      },
      {
        id: 'autoReview',
        enableSorting: false,
        header: t('autoReview'),
        cell: ({ row }) => <AutoReviewSelect workspace={row.original.workspaceId} value={row.original.autoReview} withInherit align="start" />,
        meta: { label: t('autoReview') },
      },
      {
        id: 'reviewLimit',
        enableSorting: false,
        header: t('reviewLimit'),
        cell: ({ row }) => <LimitInput workspace={row.original.workspaceId} value={row.original.reviewDailyLimit} align="start" kind="review" />,
        meta: { label: t('reviewLimit') },
      },
    ],
    [t]
  );
  return <DataTable columns={columns} data={repos} getRowId={(repo) => repo.workspaceId} layout="auto" density="compact" />;
}

/** The extraction log: one row per rules or LLM run. */
function RunsTable({ runs, nowMs }: { runs: RunRow[]; nowMs: number }) {
  const t = useT();
  const columns = useMemo<DataTableColumnDef<RunRow>[]>(
    () => [
      {
        id: 'when',
        accessorFn: (run) => run.createdAt,
        sortDescFirst: true,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('when')}</DataTableColumnHeader>,
        cell: ({ row }) => <Ago iso={row.original.createdAt} nowMs={nowMs} />,
        meta: { label: t('when'), cellClassName: 'whitespace-nowrap text-muted-foreground' },
      },
      {
        id: 'step',
        accessorFn: (run) => run.method,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('step')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.method,
        meta: { label: t('step'), cellClassName: 'mono text-xs' },
      },
      {
        id: 'status',
        accessorFn: (run) => run.status,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('status')}</DataTableColumnHeader>,
        cell: ({ row }) => (
          <StatusBadge kind={STATUS_KIND[row.original.status] ?? 'disabled'}>
            <Icon n={STATUS_ICON[row.original.status] ?? 'minus'} />
            {row.original.status}
          </StatusBadge>
        ),
        meta: { label: t('status') },
      },
      {
        id: 'tool',
        accessorFn: (run) => run.tool ?? undefined,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('tool')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.tool ?? '—',
        meta: { label: t('tool'), cellClassName: 'mono text-xs' },
      },
      {
        id: 'items',
        accessorFn: (run) => run.items ?? undefined,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('items')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.items ?? '—',
        meta: { label: t('items'), cellClassName: 'mono text-xs', align: 'right' },
      },
      {
        id: 'size',
        accessorFn: (run) => run.inputBytes ?? undefined,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('size')}</DataTableColumnHeader>,
        cell: ({ row }) => kb(row.original.inputBytes),
        meta: { label: t('size'), cellClassName: 'mono text-xs', align: 'right' },
      },
      {
        id: 'took',
        accessorFn: (run) => run.durationMs ?? undefined,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('took')}</DataTableColumnHeader>,
        cell: ({ row }) => seconds(row.original.durationMs),
        meta: { label: t('took'), cellClassName: 'mono text-xs', align: 'right' },
      },
      {
        id: 'repo',
        accessorFn: (run) => run.workspaceId ?? undefined,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('repo')}</DataTableColumnHeader>,
        cell: ({ row }) => (row.original.workspaceId ? <R kind="repo">{row.original.workspaceId}</R> : '—'),
        meta: { label: t('repo'), cellClassName: 'mono text-xs' },
      },
      {
        id: 'session',
        enableSorting: false,
        header: t('session'),
        cell: ({ row }) =>
          /^[0-9A-Z]{26}$/.test(row.original.sessionId) ? (
            <Link className="hover:underline" href={`/sessions/${encodeURIComponent(row.original.sessionId)}`}>
              {row.original.sessionId.slice(-8)}
            </Link>
          ) : (
            row.original.sessionId.slice(0, 8)
          ),
        meta: { label: t('session'), cellClassName: 'mono text-xs' },
      },
      {
        id: 'trigger',
        accessorFn: (run) => run.trigger ?? undefined,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('trigger')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.trigger ?? '—',
        meta: { label: t('trigger'), cellClassName: 'text-xs text-muted-foreground' },
      },
      {
        id: 'detail',
        enableSorting: false,
        header: t('detail'),
        cell: ({ row }) => row.original.error ?? '',
        meta: { label: t('detail'), cellClassName: 'h-auto max-w-[24rem] py-2 text-xs text-muted-foreground' },
      },
    ],
    [t, nowMs]
  );
  return <DataTable columns={columns} data={runs} getRowId={(run) => String(run.id)} layout="auto" density="compact" />;
}

export function MemorySettingsView({ data }: { data: MemorySettingsData }) {
  const t = useT();
  return (
    <div data-page="settings" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0}>
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="max-w-3xl text-[13px] text-muted-foreground">{t('sub')}</p>
      </SectionMotion>
      <SectionMotion index={1}>
        <MemoryTabRow active="settings" />
      </SectionMotion>

      {data.doctor ? (
        <SectionMotion index={2}>
          <MemoryDoctorCard doctor={data.doctor} />
        </SectionMotion>
      ) : null}

      <SectionMotion index={3}>
        <Card size="flat" render={<section />} aria-labelledby="h-mem-llm">
          <div className="border-b px-4 py-3">
            <h2 id="h-mem-llm" className="text-[15px] font-semibold">
              {t('extraction')}
            </h2>
          </div>
          <div className="divide-y">
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div className="max-w-xl min-w-0">
                <p className="text-[13px] font-medium">{t('provider')}</p>
                <p className="text-xs text-muted-foreground">{t('providerHint')}</p>
              </div>
              <ProviderSelect workspace="*" value={data.global.llmProvider} withInherit={false} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div className="max-w-xl min-w-0">
                <p className="text-[13px] font-medium">{t('limit')}</p>
                <p className="text-xs text-muted-foreground">{t('limitHint')}</p>
              </div>
              <LimitInput workspace="*" value={data.global.dailyLlmLimit} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div className="max-w-xl min-w-0">
                <p className="text-[13px] font-medium">{t('autoReview')}</p>
                <p className="text-xs text-muted-foreground">{t('autoReviewHint')}</p>
              </div>
              <AutoReviewSelect workspace="*" value={data.global.autoReview} withInherit={false} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div className="max-w-xl min-w-0">
                <p className="text-[13px] font-medium">{t('reviewLimit')}</p>
                <p className="text-xs text-muted-foreground">{t('reviewLimitHint')}</p>
              </div>
              <LimitInput workspace="*" value={data.global.reviewDailyLimit} kind="review" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div className="max-w-xl min-w-0">
                <p className="text-[13px] font-medium">{t('confirmedOnly')}</p>
                <p className="text-xs text-muted-foreground">{t('confirmedOnlyHint')}</p>
              </div>
              <ConfirmedOnlySwitch on={data.global.confirmedOnly} />
            </div>
            <div className="flex flex-wrap items-center gap-6 px-4 py-3">
              <span className="lbl">{t('today')}</span>
              {data.usage.map((item) => (
                <span key={item.provider} className="mono text-[13px]">
                  {item.provider} {item.used} {t('of')} {item.limit}
                </span>
              ))}
              <span className="lbl">{t('reviewToday')}</span>
              {data.reviewUsage.map((item) => (
                <span key={item.provider} className="mono text-[13px]">
                  {item.provider} {item.used} {t('of')} {item.limit}
                </span>
              ))}
              {data.waiting > 0 ? (
                <Link className="ml-auto inline-flex items-center gap-1.5 text-[13px] text-primary hover:underline" href="/memory?tab=review">
                  <Icon n="alert" />
                  {data.waiting} {t('waiting')}
                </Link>
              ) : null}
            </div>
          </div>
          {data.repos.length > 0 ? (
            <>
              <p className="lbl border-t px-4 pt-3">{t('perRepo')}</p>
              <RepoSettingsTable repos={data.repos} />
            </>
          ) : null}
        </Card>
      </SectionMotion>

      {data.doctor?.vectors ? (
        <SectionMotion index={4}>
          <HybridCard vectors={data.doctor.vectors} />
        </SectionMotion>
      ) : null}

      <SectionMotion index={5}>
        <Card aria-labelledby="h-mem-budget" data-slot="inject-budget">
          <CardHeader className="border-b">
            <CardTitle>
              <h2 id="h-mem-budget" className="text-[15px] font-semibold">
                {t('budget')}
              </h2>
            </CardTitle>
            <CardDescription>{t('budgetHint')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6 lg:grid-cols-2">
            {data.inject.length === 0 ? <p className="text-[13px] text-muted-foreground">{t('budgetEmpty')}</p> : null}
            {data.inject.map((row) => (
              <div key={row.workspaceId} className="grid content-start gap-3" data-repo={row.workspaceId}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mono text-[13px] font-medium">
                    <R kind="repo">{row.workspaceId}</R>
                  </span>
                  {row.branch ? (
                    <Badge variant="outline" className="mono">
                      {row.branch}
                    </Badge>
                  ) : null}
                  <Badge variant="secondary" className="tabular-nums">
                    {row.items} {t('itemsShort')}
                  </Badge>
                  {!row.memoryInject ? <Badge variant="ghost">{t('injectOff')}</Badge> : null}
                  {!row.handoffInject ? <Badge variant="ghost">{t('handoffOff')}</Badge> : null}
                </div>
                <UsageMeter label={t('budgetTotal')} used={row.totalBytes} max={row.maxBytes} unit=" B" />
                <UsageMeter label={t('budgetHandoff')} used={row.handoffBytes} max={row.handoffMax} unit=" B" />
                <UsageMeter label={t('budgetProfile')} used={row.profileBytes} max={row.profileMax} unit=" B" />
                <UsageMeter label={t('budgetMemory')} used={row.memoryBytes} max={row.memoryMax} unit=" B" />
              </div>
            ))}
          </CardContent>
        </Card>
      </SectionMotion>

      <SectionMotion index={6}>
        <UnassignedPanel folders={data.unassigned} nowMs={data.nowMs} />
      </SectionMotion>

      <SectionMotion index={7}>
        <Card size="flat" render={<section />} aria-labelledby="h-mem-log">
          <div className="border-b px-4 py-3">
            <h2 id="h-mem-log" className="text-[15px] font-semibold">
              {t('log')}
            </h2>
            <p className="max-w-3xl text-xs text-muted-foreground">{t('logHint')}</p>
          </div>
          {data.runs.length === 0 ? (
            <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('noRuns')}</p>
          ) : (
            <RunsTable runs={data.runs} nowMs={data.nowMs} />
          )}
        </Card>
      </SectionMotion>
    </div>
  );
}
