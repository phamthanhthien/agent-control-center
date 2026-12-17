import { AppLink as Link } from '@/components/common/AppLink';
import { usePathname, useAppRouter as useRouter, useSearchParams } from '@/hooks/useAppRouter';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { Segmented } from '@/components/common/Segmented';
import { Icon, type IconName } from '@/components/common/Icon';
import { StatusBadge, type StatusKind } from '@/components/common/StatusBadge';
import { UsageMeter } from '@/components/ui/usage-meter';
import { Card } from '@/components/ui/card';
import { Ago } from '@/components/common/RepoCommon';
import { applyReviewAction, memoryBulkAction, reviewStepAction } from '@/features/memory/lib/actions';
import type { MemoryListData, MemoryRow, ReviewView } from '@/services/api/types';
import { useLocale } from '@/hooks/usePrefs';
import { MemoryActions, RunnerMessage, ScopeCell, StateChips, TypeTag, useMT, useRunner } from './MemoryParts';
import { MemoryLink, MemoryText } from '@/components/common/MemoryText';

/*
 * LLM review of the waiting memories. "LLM review" asks the CLI of a tool to tag each pending memory (keep, merge, rewrite,
 * reject) with a one-line reason. The tags are advice: nothing changes status until a person approves or rejects.
 */

type Pair = { en: string; vi: string };

const T = {
  run: { en: 'LLM review', vi: 'LLM review' },
  again: { en: 'Review again', vi: 'Review lại' },
  stop: { en: 'Stop', vi: 'Dừng' },
  hint: {
    en: 'The LLM tags each unconfirmed memory. It never approves or rejects by itself: you tick the ones you agree with.',
    vi: 'LLM gắn nhãn từng mục chưa xác nhận. Nó không tự duyệt hay bỏ: anh tick những mục đồng ý rồi duyệt.',
  },
  waitingToReview: { en: 'not reviewed yet', vi: 'chưa review' },
  reviewing: { en: 'Reviewing', vi: 'Đang review' },
  quota: { en: 'LLM calls today', vi: 'Lượt LLM hôm nay' },
  filter: { en: 'Filter by tag', vi: 'Lọc theo nhãn' },
  all: { en: 'All', vi: 'Tất cả' },
  none: { en: 'Not reviewed', vi: 'Chưa review' },
  keep: { en: 'Keep', vi: 'Giữ' },
  merge: { en: 'Merge', vi: 'Gộp' },
  rewrite: { en: 'Rewrite', vi: 'Viết lại' },
  reject: { en: 'Reject', vi: 'Bỏ' },
  selectKeep: { en: 'Select all keep', vi: 'Chọn hết "Giữ"' },
  selectReject: { en: 'Select all reject', vi: 'Chọn hết "Bỏ"' },
  selected: { en: 'selected', vi: 'đã chọn' },
  approve: { en: 'Approve', vi: 'Duyệt' },
  rejectArchive: { en: 'Reject (archive)', vi: 'Bỏ (lưu trữ)' },
  selectAll: { en: 'Select all on this page', vi: 'Chọn hết trang này' },
  select: { en: 'Select', vi: 'Chọn' },
  applyRewrite: { en: 'Use this text', vi: 'Dùng câu này' },
  applyMerge: { en: 'Merge now', vi: 'Gộp ngay' },
  mergeInto: { en: 'Same as', vi: 'Trùng với' },
  proposed: { en: 'Proposed', vi: 'Đề xuất' },
  applied: { en: 'applied', vi: 'đã áp dụng' },
  review: { en: 'LLM tag', vi: 'Nhãn LLM' },
  text: { en: 'Memory', vi: 'Mục' },
  empty: { en: 'No memory has this tag.', vi: 'Không có mục nào mang nhãn này.' },
  nothing: { en: 'Nothing to review.', vi: 'Không có gì để review.' },
  stopped: { en: 'Stopped.', vi: 'Đã dừng.' },
  done: { en: 'Done.', vi: 'Xong.' },
  noPending: { en: 'Pick at least one memory first.', vi: 'Hãy chọn ít nhất một mục.' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;

/** Review copy in the current language. Stable per language, so table columns can memoize on it. */
function useT() {
  const lang = useLocale();
  return useCallback((key: TKey) => T[key][lang] ?? T[key].en, [lang]);
}

const TAGS = ['keep', 'merge', 'rewrite', 'reject'] as const;
type Tag = (typeof TAGS)[number];
const TAG_KIND: Record<Tag, StatusKind> = { keep: 'synced', merge: 'primary', rewrite: 'drift', reject: 'error' };
const TAG_ICON: Record<Tag, IconName> = { keep: 'check', merge: 'gitcompare', rewrite: 'pencil', reject: 'x' };

export function TagBadge({ tag }: { tag: Tag }) {
  const t = useT();
  return (
    <StatusBadge kind={TAG_KIND[tag]}>
      <Icon n={TAG_ICON[tag]} />
      {t(tag)}
    </StatusBadge>
  );
}

/** The CTA, the quota of the day, the progress of a run and the tag filter. */
function ReviewBar({ data }: { data: MemoryListData }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { review } = data;
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const stop = useRef(false);
  const reviewed = data.review.counts.keep + review.counts.merge + review.counts.rewrite + review.counts.reject;

  const start = async (again: boolean) => {
    stop.current = false;
    setRunning(true);
    setNote(null);
    const startedAt = new Date().toISOString();
    let total = 0;
    let done = 0;
    const tally = { keep: 0, merge: 0, rewrite: 0, reject: 0 };
    let last: { ok: boolean; text: string } = { ok: true, text: t('done') };
    try {
      for (;;) {
        const step = await reviewStepAction({ workspace: data.filters.repo || undefined, again, startedAt });
        if (total === 0) total = step.total ?? 0;
        if (step.status !== 'ok') {
          last = step.status === 'done' && done > 0 ? { ok: true, text: t('done') } : { ok: step.ok, text: step.message };
          break;
        }
        done += step.reviewed ?? 0;
        for (const tag of TAGS) tally[tag] += step.tags?.[tag] ?? 0;
        setProgress({ done, total: Math.max(total, done) });
        last = { ok: true, text: `${done}: ${TAGS.map((tag) => `${tally[tag]} ${t(tag).toLowerCase()}`).join(', ')}` };
        // Refresh the table behind the bar after each batch, so tags show as they arrive.
        router.refresh();
        if ((step.remaining ?? 0) === 0 || (step.reviewed ?? 0) === 0) break;
        if (stop.current) {
          last = { ok: true, text: `${t('stopped')} ${last.text}` };
          break;
        }
      }
    } catch (error) {
      last = { ok: false, text: error instanceof Error ? error.message : 'Review failed' };
    } finally {
      setRunning(false);
      setProgress(null);
      setNote(last);
      router.refresh();
    }
  };

  const setTag = (value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value && value !== 'all') next.set('rtag', value);
    else next.delete('rtag');
    next.delete('page');
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const options = [
    { value: 'all', label: `${t('all')} ${review.counts.keep + review.counts.merge + review.counts.rewrite + review.counts.reject + review.counts.none}` },
    ...TAGS.map((tag) => ({ value: tag, label: `${t(tag)} ${review.counts[tag]}` })),
    { value: 'none', label: `${t('none')} ${review.counts.none}` },
  ];
  return (
    <Card size="flat" render={<section />} className="space-y-3 p-4" aria-label={t('run')}>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="default" disabled={running || review.unreviewed === 0} onClick={() => void start(false)}>
          <Icon n="sparkles" />
          {t('run')}
          {review.unreviewed > 0 ? <span className="mono text-xs opacity-80">{review.unreviewed}</span> : null}
        </Button>
        <Button type="button" variant="secondary" disabled={running || reviewed === 0} onClick={() => void start(true)}>
          <Icon n="history" />
          {t('again')}
        </Button>
        {running ? (
          <Button type="button" variant="ghost" onClick={() => (stop.current = true)}>
            <Icon n="x" />
            {t('stop')}
          </Button>
        ) : null}
        <span className="text-xs text-muted-foreground">
          {review.unreviewed} {t('waitingToReview')}
        </span>
        {running ? (
          <span role="status" className="text-xs text-muted-foreground">
            {t('reviewing')}… {progress ? `${progress.done}/${progress.total}` : ''}
          </span>
        ) : note ? (
          <span role="status" className={`text-xs ${note.ok ? 'text-muted-foreground' : 'text-destructive'}`}>
            {note.text}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{t('hint')}</p>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <Segmented
          className="[&>button]:flex-none [&>button]:whitespace-nowrap"
          value={review.tag || 'all'}
          onValueChange={setTag}
          options={options}
          aria-label={t('filter')}
        />
        <div className="flex flex-wrap gap-4">
          {review.usage.map((item) => (
            <UsageMeter key={item.provider} className="w-44" label={`${item.provider} · ${t('quota')}`} used={item.used} max={item.limit} />
          ))}
        </div>
      </div>
    </Card>
  );
}

function Verdict({ review, nowMs }: { review: ReviewView; nowMs: number }) {
  const t = useT();
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <TagBadge tag={review.tag} />
        <span className="mono text-xs text-muted-foreground">{review.confidence.toFixed(2)}</span>
        {review.appliedAt ? <span className="text-xs text-muted-foreground">· {t('applied')}</span> : null}
      </div>
      <p className="text-xs leading-snug text-muted-foreground">{review.reason}</p>
      {review.tag === 'rewrite' && review.proposedText ? (
        <p className="text-xs leading-snug">
          <span className="text-muted-foreground">{t('proposed')}: </span>
          <MemoryText>{review.proposedText}</MemoryText>
        </p>
      ) : null}
      {review.tag === 'merge' && review.targetId ? (
        <p className="text-xs leading-snug">
          <span className="text-muted-foreground">{t('mergeInto')}: </span>
          <Link className="hover:underline" href={`/memory/${encodeURIComponent(review.targetId)}`}>
            <MemoryText>{review.targetText ?? review.targetId}</MemoryText>
          </Link>
        </p>
      ) : null}
      <span className="sr-only">
        <Ago iso={review.reviewedAt} nowMs={nowMs} />
      </span>
    </div>
  );
}

/** The waiting memories with their LLM tag, checkboxes and bulk approve and reject. */
export function ReviewTable({ data }: { data: MemoryListData }) {
  const t = useT();
  const m = useMT();
  const runner = useRunner();
  const applier = useRunner();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const reviews = data.review.byId;

  const pickTag = (tag: Tag) => setPicked(new Set(data.rows.filter((row) => reviews[row.id]?.tag === tag).map((row) => row.id)));
  const bulk = (op: 'approve' | 'reject') => {
    // Reject archives and works on unconfirmed memories only; approve works on any of the picked ones.
    const chosen = data.rows.filter((row) => picked.has(row.id) && (op === 'approve' || row.status === 'pending')).map((row) => row.id);
    if (chosen.length === 0) return runner.run(async () => ({ ok: false, message: t('noPending') }));
    runner.run(
      () => memoryBulkAction(op, chosen),
      (result) => result.ok && setPicked(new Set())
    );
  };
  const { nowMs } = data;
  const columns = useMemo<DataTableColumnDef<MemoryRow>[]>(
    () => [
      {
        id: 'type',
        accessorFn: (row) => row.type,
        header: ({ column }) => <DataTableColumnHeader column={column}>{m('type')}</DataTableColumnHeader>,
        cell: ({ row }) => <TypeTag type={row.original.type} />,
        meta: { label: m('type'), cellClassName: 'align-top' },
      },
      {
        id: 'text',
        enableSorting: false,
        header: t('text'),
        cell: ({ row }) => (
          <>
            <div className="text-[13px] leading-snug">
              <MemoryLink id={row.original.id}>
                <MemoryText>{row.original.text}</MemoryText>
              </MemoryLink>
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              <StateChips memory={row.original} />
            </div>
          </>
        ),
        meta: { label: t('text'), cellClassName: 'h-auto max-w-[32rem] py-2 align-top' },
      },
      {
        id: 'review',
        accessorFn: (row) => reviews[row.id]?.tag,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('review')}</DataTableColumnHeader>,
        cell: ({ row }) => {
          const review = reviews[row.original.id];
          return review ? <Verdict review={review} nowMs={nowMs} /> : <span className="text-xs text-muted-foreground">{t('none')}</span>;
        },
        meta: { label: t('review'), cellClassName: 'h-auto max-w-[26rem] py-2 align-top' },
      },
      {
        id: 'where',
        enableSorting: false,
        header: m('where'),
        cell: ({ row }) => <ScopeCell memory={row.original} />,
        meta: { label: m('where'), cellClassName: 'align-top whitespace-nowrap' },
      },
      {
        id: 'actions',
        enableSorting: false,
        enableHiding: false,
        header: '',
        cell: ({ row }) => {
          const review = reviews[row.original.id];
          const canApply = review && !review.appliedAt && (review.tag === 'rewrite' || review.tag === 'merge');
          return (
            <>
              {canApply ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="compact"
                  disabled={applier.pending}
                  onClick={() => applier.run(() => applyReviewAction(row.original.id))}
                >
                  <Icon n={review.tag === 'merge' ? 'gitcompare' : 'pencil'} />
                  {review.tag === 'merge' ? t('applyMerge') : t('applyRewrite')}
                </Button>
              ) : null}
              <MemoryActions memory={row.original} runner={runner} compact />
            </>
          );
        },
        meta: { cellClassName: 'align-top whitespace-nowrap', align: 'right' },
      },
    ],
    [t, m, reviews, nowMs, runner, applier]
  );
  const selection = useMemo(
    () => ({
      selected: picked,
      onChange: setPicked,
      rowLabel: (row: MemoryRow) => `${t('select')} ${row.id.slice(0, 8)}`,
      allLabel: t('selectAll'),
    }),
    [picked, t]
  );
  return (
    <Card size="flat" className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted px-3 py-2" role="toolbar" aria-label={t('selected')}>
        <Button type="button" variant="secondary" size="compact" onClick={() => pickTag('keep')}>
          <Icon n="check" />
          {t('selectKeep')}
        </Button>
        <Button type="button" variant="secondary" size="compact" onClick={() => pickTag('reject')}>
          <Icon n="x" />
          {t('selectReject')}
        </Button>
        <span className="text-[13px] font-medium">
          {picked.size} {t('selected')}
        </span>
        <Button type="button" variant="default" size="compact" disabled={runner.pending || picked.size === 0} onClick={() => bulk('approve')}>
          <Icon n="check" />
          {t('approve')}
        </Button>
        <Button type="button" variant="secondary" size="compact" disabled={runner.pending || picked.size === 0} onClick={() => bulk('reject')}>
          <Icon n="x" />
          {t('rejectArchive')}
        </Button>
        <RunnerMessage runner={runner} />
        <RunnerMessage runner={applier} />
      </div>
      {/* The checkbox cell sits at the top of a multi-line row, as the other cells do. */}
      <DataTable
        columns={columns}
        data={data.rows}
        getRowId={(row) => row.id}
        selection={selection}
        layout="auto"
        density="compact"
        rowClassName="[&>td:first-child]:align-top"
      />
    </Card>
  );
}

/** Review tab body for the waiting memories: the bar, then the table or an empty note. */
export function LlmReview({ data }: { data: MemoryListData }) {
  const t = useT();
  const { review } = data;
  const total = review.counts.keep + review.counts.merge + review.counts.rewrite + review.counts.reject + review.counts.none;
  if (total === 0 && data.rows.length === 0) return null;
  return (
    <div className="space-y-3">
      <ReviewBar data={data} />
      {data.rows.length === 0 ? (
        <Card size="flat" render={<p />} className="px-4 py-6 text-center text-[13px] text-muted-foreground">
          {t('empty')}
        </Card>
      ) : (
        <ReviewTable key={data.rows.map((row) => row.id).join('')} data={data} />
      )}
    </div>
  );
}
