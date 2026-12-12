import type { OverviewRepoStatus } from '@acc/server-client/browser';
import { useI18n } from '@/hooks/useI18n';
import { Icon } from './Icon';
import { StatusBadge } from './StatusBadge';

/** Workspace status chip (apps/web repo-common `StatusChip`). */
export function RepoStatusChip({ status, drift }: { status: OverviewRepoStatus; drift: number }) {
  const { t } = useI18n();
  if (status === 'drift')
    return (
      <StatusBadge kind="drift" tip="st_drift">
        <Icon n="alert" />
        {t('m.st.drift')} {drift}
      </StatusBadge>
    );
  if (status === 'synced')
    return (
      <StatusBadge kind="synced" tip="st_synced">
        <Icon n="check" />
        {t('m.st.synced')}
      </StatusBadge>
    );
  if (status === 'running')
    return (
      <StatusBadge kind="running" tip="st_running">
        <Icon n="loader" className="animate-spin" />
        {t('m.st.syncing')}
      </StatusBadge>
    );
  if (status === 'error')
    return (
      <StatusBadge kind="error" tip="st_error">
        <Icon n="x" />
        {t('m.st.error')}
      </StatusBadge>
    );
  return (
    <StatusBadge kind="disabled" tip="st_disabled">
      <Icon n="minus" />
      {t('m.st.disabled')}
    </StatusBadge>
  );
}
