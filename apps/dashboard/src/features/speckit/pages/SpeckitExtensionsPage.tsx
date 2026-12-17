import { useMemo } from 'react';
import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { useI18n } from '@/hooks/useI18n';
import { DASH, DOT } from '@/lib/glyphs';
import type { SpeckitExtension } from '@/services/api/integrations-types';
import { useSpeckitExtensionsQuery } from '@/services/queries/speckit/useSpeckitExtensionsQuery';
import { SpeckitTabs } from '../components/SpeckitTabs';

/** Library > Spec Kit > Extensions: what lives in registry/speckit/extensions/ (apps/web `/library/speckit/extensions`). */
export function SpeckitExtensionsPage() {
  const { t } = useI18n();
  const query = useSpeckitExtensionsQuery();
  const columns = useMemo<DataTableColumnDef<SpeckitExtension>[]>(
    () => [
      {
        id: 'ext',
        accessorFn: (item) => item.title ?? item.id,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.ext')}</DataTableColumnHeader>,
        cell: ({ row: { original: item } }) => (
          <>
            <p className="font-medium">{item.title ?? item.id}</p>
            <p className="mono text-xs text-muted-foreground">{item.id}</p>
          </>
        ),
        meta: { label: t('d.sk.ext') },
      },
      {
        id: 'files',
        enableSorting: false,
        header: t('d.ws.files'),
        cell: ({ row }) => row.original.files.join(` ${DOT} `) || DASH,
        meta: { label: t('d.ws.files'), cellClassName: 'mono text-xs text-muted-foreground' },
      },
    ],
    [t]
  );
  if (query.isPending) return <PageSkeleton cards={0} rows={4} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const items = query.data;
  return (
    <div data-page="speckit-extensions" className="mx-auto max-w-4xl space-y-4">
      <SectionMotion index={0}>
        <PageHeader
          size="md"
          title={t('d.sk.ext_title')}
          sub={
            <>
              {t('d.sk.ext_sub')} <span className="mono">registry/speckit/extensions/</span>
            </>
          }
        />
      </SectionMotion>
      <SectionMotion index={1}>
        <SpeckitTabs current="extensions" />
      </SectionMotion>
      <SectionMotion index={2}>
        {items.length === 0 ? (
          <EmptyPanel icon="layers" title={t('d.sk.ext_none')} text={t('d.sk.ext_none_text')} />
        ) : (
          <Card size="flat" className="overflow-hidden">
            <DataTable columns={columns} data={items} getRowId={(item) => item.id} layout="auto" density="compact" />
          </Card>
        )}
      </SectionMotion>
    </div>
  );
}
