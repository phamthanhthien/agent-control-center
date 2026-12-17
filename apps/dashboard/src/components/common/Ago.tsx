import { useCallback } from 'react';
import { useI18n } from '@/hooks/useI18n';
import { agoUnit } from '@/lib/format';

/** "14 min ago" text of an ISO time (apps/web `useAgoText`). */
export function useAgoText() {
  const { t } = useI18n();
  return useCallback(
    (iso: string | null | undefined, nowMs: number): string => {
      const unit = agoUnit(iso, nowMs);
      if (!unit) return '—';
      if (unit.key === 'now') return t('m.rel.now');
      if (unit.key === 'yesterday') return t('m.rel.yesterday');
      return t(unit.key === 'min' ? 'm.rel.min' : unit.key === 'hr' ? 'm.rel.hr' : 'm.rel.day', { n: unit.n });
    },
    [t]
  );
}

/** Relative time as text, with the absolute time in the title. */
export function Ago({ iso, nowMs, className }: { iso: string | null | undefined; nowMs: number; className?: string }) {
  const ago = useAgoText();
  if (!iso) return <span className={className}>—</span>;
  return (
    <time dateTime={iso} title={new Date(iso).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'} className={className}>
      {ago(iso, nowMs)}
    </time>
  );
}
