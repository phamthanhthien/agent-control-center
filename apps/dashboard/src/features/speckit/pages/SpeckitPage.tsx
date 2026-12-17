import { ErrorState } from '@/components/common/ErrorState';
import { EmptyPanel } from '@/components/common/EmptyPanel';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Icon } from '@/components/common/Icon';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { useSpeckitQuery } from '@/services/queries/speckit/useSpeckitQuery';
import { PhaseDots } from '../components/PhaseDots';
import { SpecsTable } from '../components/SpecsTable';
import { SpeckitSummary } from '../components/SpeckitSummary';
import { SpeckitTabs } from '../components/SpeckitTabs';
import { SpeckitWorkspaces } from '../components/SpeckitWorkspaces';

/** Library > Spec Kit > Preset: install state, constitutions and the specs in progress (apps/web `/library/speckit/preset`). */
export function SpeckitPage() {
  const { t } = useI18n();
  const query = useSpeckitQuery();
  if (query.isPending) return <PageSkeleton cards={4} rows={5} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const data = query.data;
  const stale = query.isFetching;
  return (
    <div data-page="speckit" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0}>
        <PageHeader
          size="md"
          title={t('d.sk.title')}
          sub={t('d.sk.sub')}
          actions={
            <>
              <span className="mono hidden text-xs text-muted-foreground lg:inline">acc speckit status</span>
              <Button variant="secondary" type="button" disabled={stale} onClick={() => void query.refetch()}>
                <Icon n="refresh" className={stale ? 'animate-spin' : ''} />
                {t('d.sk.recheck')}
              </Button>
            </>
          }
        />
      </SectionMotion>
      <SectionMotion index={1}>
        <SpeckitTabs current="preset" />
      </SectionMotion>
      <SpeckitSummary data={data} />
      <SpeckitWorkspaces data={data} index={3} />
      <SectionMotion index={5}>
        <Card size="flat" render={<section aria-labelledby="h-spec" />} className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <h2 id="h-spec" className="text-[15px] font-semibold">
              {t('d.sk.specs_title')}
            </h2>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <PhaseDots phases={['d', 'r', '']} />
              <span>{t('d.sk.legend')}</span>
            </div>
          </div>
          {data.specs.length === 0 ? (
            <EmptyPanel
              icon="layers"
              title={t('d.sk.specs_none')}
              text={t('d.sk.specs_none_text')}
              cli="specify init"
              className="rounded-none border-0 shadow-none"
            />
          ) : (
            <SpecsTable specs={data.specs} />
          )}
          <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">{t('d.sk.progress_note')}</p>
        </Card>
      </SectionMotion>
    </div>
  );
}
