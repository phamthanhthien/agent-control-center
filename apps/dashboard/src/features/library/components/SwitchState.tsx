import type { SwitchResult } from '../lib/switch-state';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';

/** What a choice comes to: on or off, and what decided it (locked, repo, global, default). */
export function SwitchState({ result }: { result: SwitchResult | null }) {
  const { t } = useI18n();
  if (!result) return <span className="text-muted-foreground">—</span>;
  return (
    <StatusBadge kind={result.on ? 'synced' : 'disabled'} title={t(`d.lib.by.${result.decidedBy}` as MessageKey)}>
      {result.on ? t('d.lib.state_on') : t('d.lib.state_off')}
    </StatusBadge>
  );
}
