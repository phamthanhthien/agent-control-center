import { AppLink as Link } from '@/components/common/AppLink';
import { Button } from '@/components/ui/button';
import { Tag } from '@/components/ui/tag';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/common/Icon';
import { MorphStateIcon } from '@/components/common/MorphStateIcon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Ago } from '@/components/common/RepoCommon';
import { memoryBulkAction, resolveConflictAction } from '@/features/memory/lib/actions';
import { useLocale } from '@/hooks/usePrefs';
import type { ConflictView, MemoryRow, PromotionSuggestion } from '@/services/api/types';
import type { PromotedView } from '@/services/api/types';
import { PromotedSection, PromotionSection } from './MemoryPromote';
import { RunnerMessage, ScopeCell, TypeTag, useRunner, type Runner } from './MemoryParts';
import { MemoryText } from '@/components/common/MemoryText';

/* To review: pairs of memories side by side, pairs ACC could not compare without an LLM, and memories that may be out of date. */

type Pair = { en: string; vi: string };

const T = {
  conflicts: { en: 'Conflicts', vi: 'Mâu thuẫn' },
  conflictsHint: {
    en: 'The new memory says the opposite of one that is active. Nothing is overwritten until you choose.',
    vi: 'Mục mới nói ngược với một mục đang dùng. Không có gì bị ghi đè cho đến khi anh chọn.',
  },
  compare: { en: 'Needs a look', vi: 'Cần xem' },
  compareHint: {
    en: 'These look related, but no LLM was free to say whether they agree (it is off, out of credit for today, or not installed). Both stay as they are.',
    vi: 'Hai mục có vẻ liên quan, nhưng chưa có LLM nào rảnh để nói chúng có khớp nhau không (đang tắt, hết hạn mức hôm nay hoặc chưa cài). Cả hai giữ nguyên.',
  },
  stale: { en: 'May be out of date', vi: 'Có thể đã cũ' },
  staleHint: {
    en: 'These name a file or folder that is no longer in the repo.',
    vi: 'Các mục này nhắc tới file hoặc thư mục không còn trong repo.',
  },
  current: { en: 'Current', vi: 'Hiện tại' },
  incoming: { en: 'New', vi: 'Mới' },
  replace: { en: 'Replace with new', vi: 'Thay bằng mục mới' },
  keepBoth: { en: 'Keep both', vi: 'Giữ cả hai' },
  keepOld: { en: 'Keep current', vi: 'Giữ mục hiện tại' },
  merge: { en: 'Merge', vi: 'Gộp' },
  stillTrue: { en: 'Still true', vi: 'Vẫn đúng' },
  archive: { en: 'Archive', vi: 'Lưu trữ' },
  open: { en: 'Open', vi: 'Mở' },
  confidence: { en: 'confidence', vi: 'độ tin' },
  seen: { en: 'seen', vi: 'gặp' },
  unconfirmed: { en: 'Unconfirmed', vi: 'Chưa xác nhận' },
  active: { en: 'Active', vi: 'Đang dùng' },
  waiting: { en: 'Waiting for approval', vi: 'Chờ duyệt' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;

function useT() {
  const lang = useLocale();
  return (key: TKey) => T[key][lang] ?? T[key].en;
}

function Side({ label, memory, nowMs }: { label: string; memory: MemoryRow; nowMs: number }) {
  const t = useT();
  return (
    <div className="min-w-0 space-y-1.5 p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="lbl">{label}</span>
        <TypeTag type={memory.type} />
        <StatusBadge kind={memory.status === 'pending' ? 'drift' : 'synced'}>
          <MorphStateIcon off="check" on="alert" state={memory.status === 'pending'} />
          {memory.status === 'pending' ? t('unconfirmed') : t('active')}
        </StatusBadge>
      </div>
      <p className="text-[13px] leading-snug">
        <Link className="hover:underline" href={`/memory/${encodeURIComponent(memory.id)}`}>
          <MemoryText>{memory.text}</MemoryText>
        </Link>
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <ScopeCell memory={memory} />
        <span className="mono">
          {t('confidence')} {memory.confidence.toFixed(2)}
        </span>
        <span className="mono">
          {t('seen')} {memory.count}×
        </span>
        <Ago iso={memory.createdAt} nowMs={nowMs} />
      </div>
    </div>
  );
}

function PairCard({ pair, nowMs, runner }: { pair: ConflictView; nowMs: number; runner: Runner }) {
  const t = useT();
  const act = (resolution: 'replace' | 'keep-both' | 'keep-old' | 'merge') => () => runner.run(() => resolveConflictAction(pair.id, resolution));
  const review = pair.kind === 'review';
  return (
    <Card size="flat" render={<article />} className="overflow-hidden" aria-label={pair.newer.text.slice(0, 60)}>
      <div className="grid divide-y md:grid-cols-2 md:divide-x md:divide-y-0">
        <Side label={t('current')} memory={pair.older} nowMs={nowMs} />
        <Side label={t('incoming')} memory={pair.newer} nowMs={nowMs} />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-3 py-2">
        <Button type="button" variant="default" size="compact" disabled={runner.pending} onClick={act('replace')}>
          <Icon n="check" />
          {t('replace')}
        </Button>
        <Button type="button" variant="secondary" size="compact" disabled={runner.pending} onClick={act('keep-both')}>
          <Icon n="layers" />
          {t('keepBoth')}
        </Button>
        {review ? (
          <Button type="button" variant="secondary" size="compact" disabled={runner.pending} onClick={act('merge')}>
            <Icon n="gitcompare" />
            {t('merge')}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="compact" disabled={runner.pending} onClick={act('keep-old')}>
          <Icon n="x" />
          {t('keepOld')}
        </Button>
        {pair.reason ? <span className="ml-auto max-w-md text-xs text-muted-foreground">{pair.reason}</span> : null}
      </div>
    </Card>
  );
}

function PairSection({
  id,
  title,
  hint,
  pairs,
  nowMs,
  runner,
}: {
  id: string;
  title: string;
  hint: string;
  pairs: ConflictView[];
  nowMs: number;
  runner: Runner;
}) {
  if (pairs.length === 0) return null;
  return (
    <section className="space-y-2" aria-labelledby={id}>
      <div>
        <h2 id={id} className="text-[15px] font-semibold">
          {title} <Tag>{pairs.length}</Tag>
        </h2>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {pairs.map((pair) => (
        <PairCard key={pair.id} pair={pair} nowMs={nowMs} runner={runner} />
      ))}
    </section>
  );
}

function StaleSection({ rows, nowMs, runner }: { rows: MemoryRow[]; nowMs: number; runner: Runner }) {
  const t = useT();
  if (rows.length === 0) return null;
  const act = (op: 'still-true' | 'archive', id: string) => () => runner.run(() => memoryBulkAction(op, [id]));
  return (
    <section className="space-y-2" aria-labelledby="review-stale">
      <div>
        <h2 id="review-stale" className="text-[15px] font-semibold">
          {t('stale')} <Tag>{rows.length}</Tag>
        </h2>
        <p className="text-xs text-muted-foreground">{t('staleHint')}</p>
      </div>
      <Card size="flat" render={<ul />} className="divide-y">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
            <TypeTag type={row.type} />
            <span className="min-w-0 flex-1 text-[13px] leading-snug">
              <Link className="hover:underline" href={`/memory/${encodeURIComponent(row.id)}`}>
                <MemoryText>{row.text}</MemoryText>
              </Link>
            </span>
            <span className="text-xs text-muted-foreground">
              <ScopeCell memory={row} /> · <Ago iso={row.updatedAt} nowMs={nowMs} />
            </span>
            <span className="inline-flex items-center gap-1">
              <Button type="button" variant="secondary" size="compact" disabled={runner.pending} onClick={act('still-true', row.id)}>
                <Icon n="check" />
                {t('stillTrue')}
              </Button>
              <Button render={<Link href={`/memory/${encodeURIComponent(row.id)}`} />} nativeButton={false} variant="ghost" size="compact">
                <Icon n="pencil" />
                {t('open')}
              </Button>
              <Button type="button" variant="ghost" size="compact" disabled={runner.pending} onClick={act('archive', row.id)}>
                <Icon n="minus" />
                {t('archive')}
              </Button>
            </span>
          </li>
        ))}
      </Card>
    </section>
  );
}

export function ReviewPanel({
  conflicts,
  stale,
  promotions,
  promoted,
  nowMs,
  hasRows,
}: {
  conflicts: ConflictView[];
  stale: MemoryRow[];
  promotions: PromotionSuggestion[];
  promoted: PromotedView[];
  nowMs: number;
  hasRows: boolean;
}) {
  const t = useT();
  const runner = useRunner();
  const clashes = conflicts.filter((pair) => pair.kind !== 'review');
  const compare = conflicts.filter((pair) => pair.kind === 'review');
  if (conflicts.length === 0 && stale.length === 0 && promotions.length === 0 && promoted.length === 0) return null;
  return (
    <div className="space-y-5">
      {runner.message ? (
        <div>
          <RunnerMessage runner={runner} />
        </div>
      ) : null}
      <PairSection id="review-conflicts" title={t('conflicts')} hint={t('conflictsHint')} pairs={clashes} nowMs={nowMs} runner={runner} />
      <PairSection id="review-compare" title={t('compare')} hint={t('compareHint')} pairs={compare} nowMs={nowMs} runner={runner} />
      <StaleSection rows={stale} nowMs={nowMs} runner={runner} />
      <PromotionSection items={promotions} nowMs={nowMs} runner={runner} />
      <PromotedSection items={promoted} nowMs={nowMs} />
      {hasRows ? <h2 className="text-[15px] font-semibold">{t('waiting')}</h2> : null}
    </div>
  );
}
