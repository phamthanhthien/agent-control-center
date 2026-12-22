import { useState } from 'react';
import { ErrorState } from '@/components/common/ErrorState';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DEFAULT_THRESHOLDS, nf, THRESHOLD_KEYS } from '@/features/budget/lib/budget';
import { useI18n } from '@/hooks/useI18n';
import { failureMessage, type BudgetLimits } from '@/services/api/writes';
import { parseLimits } from '../lib/budget-limits';
import { useResetBudgetLimitsMutation, useSaveBudgetLimitsMutation } from '@/services/mutations/settings/useBudgetLimitsMutations';
import { useBudgetThresholdsQuery } from '@/services/queries/budget/useBudgetThresholdsQuery';
import { SettingsHeader } from '../components/SettingsHeader';

const LABEL = { rules: 'b.st.rules', skills: 'b.st.skills', total: 'b.st.total', bundleSkills: 'b.st.bundleSkills' } as const;
type Texts = Record<keyof BudgetLimits, string>;

const textsOf = (limits: BudgetLimits): Texts => Object.fromEntries(THRESHOLD_KEYS.map((key) => [key, String(limits[key])])) as Texts;

/** Settings > Context budget: the limits that colour the bars and raise warnings in every workspace (written by the local server). */
export function BudgetSettingsPage() {
  const query = useBudgetThresholdsQuery();
  if (query.isPending) return <PageSkeleton cards={0} rows={4} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  // A new key per answer resets the fields to what is stored after a save, a reset or a refetch.
  return <BudgetForm key={THRESHOLD_KEYS.map((key) => query.data[key]).join(':')} limits={query.data} />;
}

function BudgetForm({ limits }: { limits: BudgetLimits }) {
  const { t } = useI18n();
  const save = useSaveBudgetLimitsMutation();
  const reset = useResetBudgetLimitsMutation();
  const [texts, setTexts] = useState<Texts>(() => textsOf(limits));
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const pending = save.isPending || reset.isPending;
  const done = {
    onSuccess: () => setNote({ kind: 'ok', text: t('b.st.saved') }),
    onError: (error: unknown) => setNote({ kind: 'error', text: failureMessage(error, t('b.st.invalid')) }),
  };
  const onSave = () => {
    const values = parseLimits(texts);
    if (!values) return setNote({ kind: 'error', text: t('b.st.invalid') });
    save.mutate(values, done);
  };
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
                  <Label htmlFor={`budget-${key}`} className="text-[13px] font-medium">
                    {t(LABEL[key])}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {key === 'bundleSkills' ? t('b.st.bundle.h') : t('b.st.default', { n: nf(DEFAULT_THRESHOLDS[key]) })}
                    {changed ? ` \u00b7 ${t('d.set.changed')}` : ''}
                  </p>
                </div>
                <Input
                  id={`budget-${key}`}
                  data-limit={key}
                  inputMode="numeric"
                  className="mono w-32 text-right tabular-nums"
                  value={texts[key]}
                  disabled={pending}
                  onChange={(event) => setTexts((current) => ({ ...current, [key]: event.target.value }))}
                />
              </div>
            );
          })}
        </Card>
      </SectionMotion>
      <SectionMotion index={2}>
        <div className="mt-4 flex items-center gap-3">
          <Button type="button" size="sm" disabled={pending} onClick={onSave}>
            {t('b.st.save')}
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => reset.mutate(undefined, done)}>
            {t('b.st.reset')}
          </Button>
          {note ? (
            <span role={note.kind === 'error' ? 'alert' : 'status'} className={`text-xs ${note.kind === 'error' ? 'text-error' : 'text-muted-foreground'}`}>
              {note.text}
            </span>
          ) : null}
        </div>
        <p className="mt-4 text-xs text-muted-foreground">{t('d.set.budget_edit')}</p>
      </SectionMotion>
    </div>
  );
}
