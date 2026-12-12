import { Icon, type IconName } from '@/components/common/Icon';
import { StatusBadge, type StatusKind } from '@/components/common/StatusBadge';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import type { HandoffStatus } from '../lib/handoff';

const ST: Record<HandoffStatus, [kind: StatusKind, icon: IconName, key: MessageKey]> = {
  running: ['running', 'loader', 'd.h.st.running'],
  turn_done: ['synced', 'check', 'd.h.st.turn_done'],
  interrupted: ['error', 'alert', 'd.h.st.interrupted'],
  ended: ['disabled', 'minus', 'd.h.st.ended'],
};

/** Icon plus label, never colour alone. */
export function HandoffChip({ status }: { status: HandoffStatus }) {
  const { t } = useI18n();
  const [kind, icon, key] = ST[status];
  return (
    <StatusBadge kind={kind}>
      <Icon n={icon} className={status === 'running' ? 'pulse' : ''} />
      {t(key)}
    </StatusBadge>
  );
}
