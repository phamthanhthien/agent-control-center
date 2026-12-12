import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { DASH, DOT } from '@/lib/glyphs';
import { useSpeckitExtensionsQuery } from '@/services/queries/speckit/useSpeckitExtensionsQuery';
import { SpeckitTabs } from '../components/SpeckitTabs';

/** Library > Spec Kit > Extensions: what lives in registry/speckit/extensions/ (apps/web `/library/speckit/extensions`). */
export function SpeckitExtensionsPage() {
  const { t } = useI18n();
  const query = useSpeckitExtensionsQuery();
  if (query.isPending) return <PageSkeleton cards={0} rows={4} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const items = query.data;
  return (
    <div data-page="speckit-extensions" className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        size="md"
        title={t('d.sk.ext_title')}
        sub={
          <>
            {t('d.sk.ext_sub')} <span className="mono">registry/speckit/extensions/</span>
          </>
        }
      />
      <SpeckitTabs current="extensions" />
      {items.length === 0 ? (
        <EmptyState icon="layers" title={t('d.sk.ext_none')} text={t('d.sk.ext_none_text')} />
      ) : (
        <Card size="flat" className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('d.sk.ext')}</TableHead>
                <TableHead>{t('d.ws.files')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <p className="font-medium">{item.title ?? item.id}</p>
                    <p className="mono text-xs text-muted-foreground">{item.id}</p>
                  </TableCell>
                  <TableCell className="mono text-xs text-muted-foreground">{item.files.join(` ${DOT} `) || DASH}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
