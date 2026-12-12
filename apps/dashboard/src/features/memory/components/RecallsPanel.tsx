import type { MemoryListResponse } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { MemoryTypeChip } from './MemoryChips';
import { RecallsTable } from './RecallsTable';

type Used = MemoryListResponse['used'];

/** The "Recall log" tab: the memories agents were handed most, the active ones never handed out, and the latest recalls. */
export function RecallsPanel({ data }: { data: Pick<MemoryListResponse, 'recalls' | 'used' | 'nowMs'> }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <UsedCard id="mem-used" title={t('d.mem.recalls.used')} rows={data.used.recalled} empty={t('d.mem.recalls.used_none')} />
        <UsedCard id="mem-never" title={t('d.mem.recalls.never')} rows={data.used.neverRecalled} empty={t('d.mem.recalls.never_none')} />
      </div>
      <Card size="flat" render={<section aria-labelledby="mem-log" />} className="overflow-hidden">
        <h2 id="mem-log" className="border-b px-4 py-3 text-[15px] font-semibold">
          {t('d.mem.recalls.log')}
        </h2>
        <RecallsTable rows={data.recalls} nowMs={data.nowMs} />
      </Card>
    </div>
  );
}

function UsedCard({ id, title, rows, empty }: { id: string; title: string; rows: Used['recalled']; empty: string }) {
  const { t } = useI18n();
  return (
    <Card size="flat" render={<section aria-labelledby={id} />} className="overflow-hidden">
      <h2 id={id} className="border-b px-4 py-3 text-[15px] font-semibold">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y">
          {rows.map((row) => (
            <li key={row.id} className="flex items-start gap-3 px-4 py-2.5 text-[13px]">
              <MemoryTypeChip type={row.type} />
              <Link className="min-w-0 flex-1 hover:underline" to="/memory/$id" params={{ id: row.id }}>
                {row.text}
              </Link>
              <span className="mono shrink-0 text-xs text-muted-foreground" title={t('d.mem.recalls.sessions', { n: row.usage.sessions })}>
                ×{row.usage.total}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
