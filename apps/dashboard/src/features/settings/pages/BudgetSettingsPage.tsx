import { CodeCopy } from '@/components/common/CodeCopy';
import { ErrorState } from '@/components/common/ErrorState';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Card } from '@/components/ui/card';
import { DEFAULT_THRESHOLDS, nf, THRESHOLD_KEYS } from '@/features/budget/lib/budget';
import { useI18n } from '@/hooks/useI18n';
import { useBudgetThresholdsQuery } from '@/services/queries/budget/useBudgetThresholdsQuery';
import { SettingsHeader } from '../components/SettingsHeader';

const LABEL = { rules: 'b.st.rules', skills: 'b.st.skills', total: 'b.st.total', bundleSkills: 'b.st.bundleSkills' } as const;

/**
 * Settings > Context budget: the limits that colour the bars and raise warnings in every workspace. Editing writes to the
 * database, which the local server does not serve yet, so this page shows them and the command that changes them.
 */
export function BudgetSettingsPage() {
  const { t } = useI18n();
  const query = useBudgetThresholdsQuery();
  if (query.isPending) return <PageSkeleton cards={0} rows={4} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const limits = query.data;
  return (
    <div data-page="settings-budget" className="max-w-3xl">
      <SettingsHeader title={t('b.st.title')} sub={t('b.st.hint')} />
      <SectionMotion index={1}>
        <Card size="flat" render={<section aria-label={t('b.st.title')} />} className="mt-6 divide-y">
          {THRESHOLD_KEYS.map((key) => {
            const changed = limits[key] !== DEFAULT_THRESHOLDS[key];
            return (
              <div key={key} className="flex items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium">{t(LABEL[key])}</p>
                  <p className="text-xs text-muted-foreground">
                    {key === 'bundleSkills' ? t('b.st.bundle.h') : t('b.st.default', { n: nf(DEFAULT_THRESHOLDS[key]) })}
                    {changed ? ` \u00b7 ${t('d.set.changed')}` : ''}
                  </p>
                </div>
                <span className="mono w-32 text-right text-[13px] tabular-nums" data-limit={key}>
                  {limits[key] > 0 ? nf(limits[key]) : t('d.set.limit_off')}
                </span>
              </div>
            );
          })}
        </Card>
      </SectionMotion>
      <SectionMotion index={2}>
        <p className="mt-4 text-xs text-muted-foreground">{t('d.set.budget_edit')}</p>
        <CodeCopy cmd="acc budget thresholds --set rules=5000" className="mt-2 max-w-md py-1" />
      </SectionMotion>
    </div>
  );
}
