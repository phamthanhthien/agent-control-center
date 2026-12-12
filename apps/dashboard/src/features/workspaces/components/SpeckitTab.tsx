import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { SpecsTable } from '@/features/speckit/components/SpecsTable';
import { specsOf } from '@/features/speckit/lib/speckit';
import { useI18n } from '@/hooks/useI18n';
import { useSpeckitQuery } from '@/services/queries/speckit/useSpeckitQuery';

/** The Spec Kit features of one workspace, with the install and constitution state of its folder. */
export function SpeckitTab({ id }: { id: string }) {
  const { t } = useI18n();
  const query = useSpeckitQuery();
  if (query.isPending) return <PageSkeleton cards={0} rows={3} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const specs = specsOf(query.data, id);
  const install = query.data.workspaces.find((ws) => ws.id === id);
  const constitution = query.data.constitutions.find((c) => c.id === id);
  return (
    <div className="space-y-4">
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {install?.installed ? (
          <StatusBadge kind="synced">{t('d.sk.installed')}</StatusBadge>
        ) : (
          <StatusBadge kind="disabled">{t('d.sk.not_installed_short')}</StatusBadge>
        )}
        {constitution ? (
          <StatusBadge kind={constitution.status === 'present' ? 'synced' : constitution.status === 'behind' ? 'drift' : 'disabled'}>
            {t('d.sk.constitution')}: {constitution.version ?? t('d.sk.none')}
          </StatusBadge>
        ) : null}
      </p>
      {specs.length === 0 ? (
        <EmptyPanel icon="layers" title={t('v.ws_speckit_none')} className="py-8" />
      ) : (
        <Card size="flat" className="overflow-hidden">
          <SpecsTable specs={specs} showWorkspace={false} />
        </Card>
      )}
    </div>
  );
}
