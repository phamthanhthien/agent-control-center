'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { BudgetThresholds } from '@acc/core';
import { Button } from '@acc/ui/components/button';
import { Card } from '@acc/ui/components/card';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { resetBudgetLimitsAction, saveBudgetLimitsAction } from '@/features/budget/server/actions';
import { useBt } from './budget-parts';

const LABEL = { rules: 'b.st.rules', skills: 'b.st.skills', total: 'b.st.total', bundleSkills: 'b.st.bundleSkills' } as const;
const MAX = 10_000_000;
/** Same keys as `THRESHOLD_KEYS` in @acc/core, which a client component cannot import (it reads files). */
const THRESHOLD_KEYS = ['rules', 'skills', 'total', 'bundleSkills'] as const;

/** Settings › Context budget: the limits that colour the bars and raise warnings in every workspace. */
export function BudgetSettingsView({ limits, defaults }: { limits: BudgetThresholds; defaults: BudgetThresholds }) {
  const t = useBt();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [text, setText] = useState<Record<keyof BudgetThresholds, string>>(
    () => Object.fromEntries(THRESHOLD_KEYS.map((key) => [key, String(limits[key])])) as Record<keyof BudgetThresholds, string>
  );
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const parsed = (): BudgetThresholds | null => {
    const out = {} as BudgetThresholds;
    for (const key of THRESHOLD_KEYS) {
      const value = Number(text[key]);
      if (!/^\d+$/.test(text[key].trim()) || !Number.isInteger(value) || value > MAX) return null;
      out[key] = value;
    }
    return out;
  };

  const save = () => {
    const values = parsed();
    if (!values) {
      setNote({ kind: 'error', text: t('b.st.invalid') });
      return;
    }
    start(async () => {
      const res = await saveBudgetLimitsAction(values);
      setNote(res.ok ? { kind: 'ok', text: t('b.st.saved') } : { kind: 'error', text: res.message });
      router.refresh();
    });
  };

  const reset = () =>
    start(async () => {
      const res = await resetBudgetLimitsAction();
      if (res.ok) {
        setText(Object.fromEntries(THRESHOLD_KEYS.map((key) => [key, String(defaults[key])])) as Record<keyof BudgetThresholds, string>);
        setNote({ kind: 'ok', text: t('b.st.saved') });
      } else setNote({ kind: 'error', text: res.message });
      router.refresh();
    });

  return (
    <div data-page="settings-budget" className="max-w-3xl">
      <h1 className="text-xl font-semibold">{t('b.st.title')}</h1>
      <p className="mt-1 text-[13px] text-muted-foreground">{t('b.st.hint')}</p>
      <Card size="flat" render={<section />} className="mt-6 divide-y" aria-label={t('b.st.title')}>
        {THRESHOLD_KEYS.map((key) => (
          <div key={key} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <Label htmlFor={`budget-${key}`} className="text-[13px] font-medium">
                {t(LABEL[key])}
              </Label>
              <p className="text-xs text-muted-foreground">
                {key === 'bundleSkills' ? t('b.st.bundle.h') : t('b.st.default', { n: defaults[key].toLocaleString('en-US') })}
              </p>
            </div>
            <Input
              id={`budget-${key}`}
              inputMode="numeric"
              className="mono w-32 text-right tabular-nums"
              value={text[key]}
              disabled={pending}
              onChange={(event) => setText((current) => ({ ...current, [key]: event.target.value }))}
            />
          </div>
        ))}
      </Card>
      <div className="mt-4 flex items-center gap-3">
        <Button type="button" variant="default" size="sm" disabled={pending} onClick={save}>
          {t('b.st.save')}
        </Button>
        <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={reset}>
          {t('b.st.reset')}
        </Button>
        {note ? (
          <span role={note.kind === 'error' ? 'alert' : 'status'} className={`text-xs ${note.kind === 'error' ? 'text-error' : 'text-muted-foreground'}`}>
            {note.text}
          </span>
        ) : null}
      </div>
      <p className="mono mt-4 text-xs text-muted-foreground">{t('b.st.cli')}</p>
    </div>
  );
}
