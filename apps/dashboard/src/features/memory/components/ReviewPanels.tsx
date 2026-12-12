import type { MemoryListResponse } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { MemoryFlags } from './MemoryChips';

/**
 * Review tab: pairs of memories that disagree and memories that name a file or package that is gone. The list below
 * holds the waiting ones. Resolving them (keep, merge, forget) stays in the legacy dashboard and `acc memory`.
 */
export function ReviewPanels({ data }: { data: Pick<MemoryListResponse, 'conflicts' | 'stale'> }) {
  const { t } = useI18n();
  if (data.conflicts.length === 0 && data.stale.length === 0) return null;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {data.conflicts.length > 0 ? (
        <Card size="flat" render={<section aria-labelledby="mem-conflicts" />} className="overflow-hidden">
          <h2 id="mem-conflicts" className="border-b px-4 py-3 text-[15px] font-semibold">
            {t('d.mem.review.conflicts', { n: data.conflicts.length })}
          </h2>
          <ul className="divide-y">
            {data.conflicts.map((pair) => (
              <li key={pair.id} className="space-y-1.5 px-4 py-3 text-[13px]">
                <Badge variant={pair.kind === 'review' ? 'drift' : 'error'}>{t(`d.mem.review.kind_${pair.kind}` as MessageKey)}</Badge>
                <p>
                  <Link className="hover:underline" to="/memory/$id" params={{ id: pair.newer.id }}>
                    {pair.newer.text}
                  </Link>
                </p>
                <p className="text-muted-foreground">
                  {t('d.mem.review.vs')}{' '}
                  <Link className="hover:underline" to="/memory/$id" params={{ id: pair.older.id }}>
                    {pair.older.text}
                  </Link>
                </p>
                {pair.reason ? <p className="text-xs text-muted-foreground">{pair.reason}</p> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {data.stale.length > 0 ? (
        <Card size="flat" render={<section aria-labelledby="mem-stale" />} className="overflow-hidden">
          <h2 id="mem-stale" className="border-b px-4 py-3 text-[15px] font-semibold">
            {t('d.mem.review.stale', { n: data.stale.length })}
          </h2>
          <ul className="divide-y">
            {data.stale.map((row) => (
              <li key={row.id} className="px-4 py-2.5 text-[13px]">
                <Link className="hover:underline" to="/memory/$id" params={{ id: row.id }}>
                  {row.text}
                </Link>
                <MemoryFlags row={row} />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
