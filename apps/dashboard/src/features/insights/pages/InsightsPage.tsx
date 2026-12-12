import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { SectionMotion } from '@/components/common/SectionMotion';
import { ToolCell } from '@/components/common/SessionChips';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { toolInfo } from '@/lib/agents';
import { downloadText } from '@/lib/download';
import { ApiError } from '@/services/api/client';
import { useInsightsQuery } from '@/services/queries/insights/useInsightsQuery';
import { DailyBudget } from '../components/DailyBudget';
import { GroupTable } from '../components/GroupTable';
import { InsightsKpis } from '../components/InsightsKpis';
import { InsightsSection } from '../components/InsightsSection';
import { SlowToolsTable, TopFilesTable, TopToolsTable } from '../components/InsightsTables';
import { RangeBar } from '../components/RangeBar';
import { DayBars, GroupBars, ShareBars } from '../components/UsageBars';
import { useInsightsNav } from '../hooks/useInsightsNav';
import { usageCsv, usageCsvName, type UsageCsvKind } from '../lib/usage-csv';

/** Usage and insights: where agent time and tokens go in a range of days (apps/web `/insights`). */
export function InsightsPage() {
  const { t } = useI18n();
  const { range, setPreset, setCustom } = useInsightsNav();
  const query = useInsightsQuery(range);
  const header = (
    <SectionMotion index={0}>
      <PageHeader
        size="md"
        title={t('i.title')}
        sub={t('i.sub')}
        actions={
          <Button variant="secondary" type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>
            <Icon n="refresh" className={query.isFetching ? 'animate-spin' : ''} />
            {t('i.refresh')}
          </Button>
        }
      />
    </SectionMotion>
  );
  const rangeBar = (
    <SectionMotion index={1}>
      <RangeBar key={`${range.from}/${range.to}`} range={range} onPreset={setPreset} onCustom={setCustom} />
    </SectionMotion>
  );
  if (query.isPending)
    return (
      <div data-page="insights" className="mx-auto max-w-[1440px] space-y-4">
        {header}
        {rangeBar}
        <SectionMotion index={2}>
          <PageSkeleton cards={4} rows={4} />
        </SectionMotion>
      </div>
    );
  // No database yet answers 503 `unavailable`: that is the empty state, not an error.
  const noDatabase = query.isError && query.error instanceof ApiError && query.error.code === 'unavailable';
  if (query.isError && !noDatabase) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const insights = query.data;
  const empty = !insights || (insights.totals.sessions === 0 && insights.totals.turns === 0);
  const csv = (kind: UsageCsvKind) => insights && downloadText(usageCsvName(kind, insights.range), usageCsv(insights, kind));
  return (
    <div data-page="insights" className="mx-auto max-w-[1440px] space-y-4">
      {header}
      {rangeBar}
      {empty || !insights ? (
        <SectionMotion index={2}>
          <EmptyPanel icon="activity" title={t('i.empty.t')} text={t('i.empty.d')} cli="acc sessions list" />
        </SectionMotion>
      ) : (
        <>
          <InsightsKpis totals={insights.totals} />
          <SectionMotion index={3}>
            <InsightsSection id="byday" title={t('i.byday')} hint={t('i.byday.hint')} onCsv={() => csv('day')}>
              <DayBars days={insights.byDay} />
              <GroupTable
                rows={insights.byDay.filter((day) => day.sessions > 0 || day.tokens !== null)}
                label={t('i.c.day')}
                cell={(row) => <span className="mono">{row.key}</span>}
              />
            </InsightsSection>
          </SectionMotion>

          <SectionMotion index={4} className="grid gap-4 xl:grid-cols-2">
            <InsightsSection id="byagent" title={t('i.byagent')} hint={t('i.byagent.hint')} onCsv={() => csv('agent')}>
              <GroupBars rows={insights.byAgent} labelOf={(key) => toolInfo(key)[0]} label={t('i.byagent')} />
              <GroupTable rows={insights.byAgent} label={t('i.c.agent')} cell={(row) => <ToolCell tool={row.key} />} />
            </InsightsSection>
            <InsightsSection id="byrepo" title={t('i.byrepo')} onCsv={() => csv('repo')}>
              <GroupBars rows={insights.byRepo.slice(0, 8)} labelOf={(key) => key} label={t('i.byrepo')} />
              <GroupTable
                rows={insights.byRepo}
                label={t('i.c.repo')}
                cell={(row) => (
                  <span className="mono text-xs">
                    <R kind="repo">{row.key}</R>
                  </span>
                )}
              />
            </InsightsSection>
          </SectionMotion>

          <SectionMotion index={5} className="grid gap-4 xl:grid-cols-2">
            <InsightsSection id="tools" title={t('i.tools')} onCsv={() => csv('tool')}>
              <TopToolsTable rows={insights.topTools} />
            </InsightsSection>
            <InsightsSection id="slow" title={t('i.slow')} hint={t('i.slow.hint')} onCsv={() => csv('slow')}>
              <SlowToolsTable rows={insights.slowTools} />
            </InsightsSection>
          </SectionMotion>

          <SectionMotion index={6} className="grid gap-4 xl:grid-cols-2">
            <InsightsSection id="files" title={t('i.files')} onCsv={() => csv('file')}>
              <TopFilesTable rows={insights.topFiles} />
            </InsightsSection>
            <InsightsSection id="multi" title={t('i.multi')}>
              {!insights.multiAgent.attributed ? (
                <p className="px-4 py-4 text-[13px] text-muted-foreground">{t('i.multi.pending')}</p>
              ) : insights.multiAgent.shares.length === 0 ? (
                <p className="px-4 py-4 text-[13px] text-muted-foreground">{t('i.multi.none')}</p>
              ) : (
                <div className="space-y-3 px-4 py-4">
                  <p className="text-xs text-muted-foreground">{t('i.multi.sessions', { n: insights.multiAgent.sessions })}</p>
                  <ShareBars shares={insights.multiAgent.shares} labelOf={(agent) => toolInfo(agent)[0]} />
                </div>
              )}
            </InsightsSection>
          </SectionMotion>
        </>
      )}
      <SectionMotion index={7}>
        <DailyBudget />
      </SectionMotion>
    </div>
  );
}
