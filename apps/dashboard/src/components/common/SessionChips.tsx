import type { SessionListRow } from '@acc/server-client/browser';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { toolInfo } from '@/lib/agents';
import { clock } from '@/lib/format';
import { Icon, type IconName } from './Icon';
import { StatusBadge, type StatusKind } from './StatusBadge';

type SessionStatus = SessionListRow['status'];
type RulesSource = SessionListRow['rules'];

export function ToolCell({ tool }: { tool: string }) {
  const [label, icon] = toolInfo(tool);
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon n={icon} className="text-muted-foreground" />
      {label}
    </span>
  );
}

const STATUS: Record<SessionStatus, [kind: StatusKind, icon: IconName, tip: string, key: MessageKey]> = {
  running: ['running', 'loader', 'st_running', 's.s.st.running'],
  idle: ['disabled', 'clock', 'st_disabled', 's.s.st.idle'],
  ended: ['synced', 'check', 'st_synced', 's.s.st.ended'],
  error: ['error', 'x', 'st_error', 's.s.st.error'],
};

/** Session status chip of the list. */
export function SessionStatusChip({ status }: { status: SessionStatus }) {
  const { t } = useI18n();
  const [kind, icon, tip, key] = STATUS[status];
  return (
    <StatusBadge kind={kind} tip={tip}>
      <Icon n={icon} className={status === 'running' ? 'pulse' : ''} />
      {t(key)}
    </StatusBadge>
  );
}

const RULES: Record<RulesSource, [kind: StatusKind, icon: IconName, key: MessageKey, tip: string]> = {
  mcp: ['synced', 'check', 's.s.rules.mcp', 'rules_mcp'],
  mcp_est: ['synced', 'check', 's.s.rules.mcp_est', 'rules_mcp'],
  files: ['disabled', 'file', 's.s.rules.files', 'rules_files'],
  none: ['drift', 'alert', 's.s.rules.none', 'rules_none'],
};

/** How the session got its rules. */
export function RulesChip({ source }: { source: RulesSource }) {
  const { t } = useI18n();
  const [kind, icon, key, tip] = RULES[source];
  return (
    <StatusBadge kind={kind} tip={tip}>
      <Icon n={icon} />
      {t(key)}
    </StatusBadge>
  );
}

/** "Today 10:48", "Yesterday 15:02", "3 days ago 16:10". `d` is the day offset the server computed. */
export function DayClock({ iso, d }: { iso: string; d: number }) {
  const { t } = useI18n();
  const day = d === 0 ? t('s.s.today') : d === 1 ? t('s.s.yday') : t('s.s.dago', { n: d });
  return (
    <>
      {day} <time dateTime={iso}>{clock(iso)}</time>
    </>
  );
}
