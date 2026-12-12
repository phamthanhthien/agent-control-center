import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { useAgoText } from '@/components/common/Ago';
import { Button } from '@/components/ui/button';
import { LEGACY_WEB_URL } from '@/configs/app-config';
import { useI18n } from '@/hooks/useI18n';
import { useOverviewQuery } from '@/services/queries/overview/useOverviewQuery';
import { ActivityFeed } from '../components/ActivityFeed';
import { AttentionCard } from '../components/AttentionCard';
import { KpiCards } from '../components/KpiCards';
import { WorkspacesCard } from '../components/WorkspacesCard';

/** Overview: what needs attention, three KPIs, the workspaces and recent activity (apps/web `/`). */
export function OverviewPage() {
  const { t, rich } = useI18n();
  const ago = useAgoText();
  const query = useOverviewQuery();
  if (query.isPending) return <PageSkeleton cards={3} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const data = query.data;
  const lastSync =
    data.repos
      .map((r) => r.lastSyncAt)
      .filter((x): x is string => x !== null)
      .sort()
      .at(-1) ?? null;
  return (
    <div data-page="overview" className="mx-auto max-w-6xl">
      <PageHeader
        title={t('v.ov_title')}
        sub={rich(
          'v.ov_sub',
          {
            machine: (
              <span className="mono">
                <R kind="machine">{data.machineId ?? '—'}</R>
              </span>
            ),
          },
          { n: data.repos.length, ago: ago(lastSync, data.nowMs) }
        )}
        actions={
          // Writes are not served by the local server yet: the action runs in the legacy dashboard.
          <Button render={<a href={`${LEGACY_WEB_URL}/`} title="acc sync --all" />} nativeButton={false} disabled={data.repos.length === 0}>
            <Icon n="refresh" />
            {t('v.ov_sync_all')}
          </Button>
        }
      />
      <AttentionCard data={data} />
      <KpiCards data={data} />
      <section className="mt-6 grid grid-cols-5 gap-4">
        <WorkspacesCard data={data} />
        <ActivityFeed data={data} />
      </section>
    </div>
  );
}
