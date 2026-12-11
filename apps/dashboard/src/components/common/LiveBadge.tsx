import { useI18n } from '@/hooks/useI18n';
import { StatusBadge } from './StatusBadge';

export type LiveState = 'off' | 'live' | 'reconnecting';

/** "Live" while the stamp poll answers, "Reconnecting" after it failed (apps/web `LiveBadge`). */
export function LiveBadge({ state }: { state: LiveState }) {
  const { t } = useI18n();
  if (state === 'off') return null;
  if (state === 'reconnecting')
    return (
      <StatusBadge kind="drift" role="status" title={t('d.live.lost')}>
        {t('d.live.reconnecting')}
      </StatusBadge>
    );
  return (
    <StatusBadge kind="running" role="status" title={t('d.live.tip')}>
      <span className="pulse size-1.5 rounded-full bg-running" aria-hidden />
      {t('d.live')}
    </StatusBadge>
  );
}
