import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { ToolCell } from '@/components/common/SessionChips';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { toolInfo } from '@/lib/agents';
import { downloadText } from '@/lib/download';
import { ApiError } from '@/services/api/client';
import { useInsightsQuery } from '@/services/queries/insights/useInsightsQuery';
import { DailyBudget } from '../components/DailyBudget';
import { GroupTable } from '../components/GroupTable';
import { InsightsKpis } from '../components/InsightsKpis';
import { InsightsSection, SectionEmpty } from '../components/InsightsSection';
import { RangeBar } from '../components/RangeBar';
import { DayBars, GroupBars, ShareBars } from '../components/UsageBars';
import { useInsightsNav } from '../hooks/useInsightsNav';
import { fmtMs } from '../lib/insights-format';
import { usageCsv, usageCsvName, type UsageCsvKind } from '../lib/usage-csv';

/** Usage and insights: where agent time and tokens go in a range of days (apps/web `/insights`). */
export function InsightsPage() {
  const { t } = useI18n();
  const { range, setPreset, setCustom } = useInsightsNav();
  const query = useInsightsQuery(range);
  const header = (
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
  );
  const rangeBar = <RangeBar key={`${range.from}/${range.to}`} range={range} onPreset={setPreset} onCustom={setCustom} />;
  if (query.isPending)
    return (
      <div data-page="insights" className="mx-auto max-w-[1440px] space-y-4">
        {header}
        {rangeBar}
        <PageSkeleton cards={4} rows={4} />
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
        <EmptyPanel icon="activity" title={t('i.empty.t')} text={t('i.empty.d')} cli="acc sessions list" />
      ) : (
        <>
          <InsightsKpis totals={insights.totals} />
          <InsightsSection id="byday" title={t('i.byday')} hint={t('i.byday.hint')} onCsv={() => csv('day')}>
            <DayBars days={insights.byDay} />
            <GroupTable
              rows={insights.byDay.filter((day) => day.sessions > 0 || day.tokens !== null)}
              label={t('i.c.day')}
              cell={(row) => <span className="mono">{row.key}</span>}
            />
          </InsightsSection>

          <div className="grid gap-4 xl:grid-cols-2">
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
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <InsightsSection id="tools" title={t('i.tools')} onCsv={() => csv('tool')}>
              {insights.topTools.length === 0 ? (
                <SectionEmpty />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('i.c.tool')}</TableHead>
                      <TableHead className="text-right">{t('i.c.calls')}</TableHead>
                      <TableHead className="text-right">{t('i.c.failures')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {insights.topTools.map((row) => (
                      <TableRow key={row.tool}>
                        <TableCell className="mono text-xs">{row.tool}</TableCell>
                        <TableCell className="mono text-right">{row.calls}</TableCell>
                        <TableCell className="mono text-right">{row.failures}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </InsightsSection>
            <InsightsSection id="slow" title={t('i.slow')} hint={t('i.slow.hint')} onCsv={() => csv('slow')}>
              {insights.slowTools.length === 0 ? (
                <SectionEmpty />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('i.c.tool')}</TableHead>
                      <TableHead className="text-right">{t('i.c.avg')}</TableHead>
                      <TableHead className="text-right">{t('i.c.max')}</TableHead>
                      <TableHead className="text-right">{t('i.c.timed')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {insights.slowTools.map((row) => (
                      <TableRow key={row.tool}>
                        <TableCell className="mono text-xs">{row.tool}</TableCell>
                        <TableCell className="mono text-right">{fmtMs(row.avgMs)}</TableCell>
                        <TableCell className="mono text-right">{fmtMs(row.maxMs)}</TableCell>
                        <TableCell className="mono text-right">{row.timed}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </InsightsSection>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <InsightsSection id="files" title={t('i.files')} onCsv={() => csv('file')}>
              {insights.topFiles.length === 0 ? (
                <SectionEmpty />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('i.c.path')}</TableHead>
                      <TableHead>{t('i.c.repo')}</TableHead>
                      <TableHead className="text-right">{t('i.c.edits')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {insights.topFiles.map((row) => (
                      <TableRow key={`${row.repo}/${row.path}`}>
                        <TableCell className="mono max-w-[28rem] truncate text-xs" title={row.path}>
                          {row.path}
                        </TableCell>
                        <TableCell className="mono text-xs">
                          <R kind="repo">{row.repo}</R>
                        </TableCell>
                        <TableCell className="mono text-right">{row.edits}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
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
          </div>
        </>
      )}
      <DailyBudget />
    </div>
  );
}
