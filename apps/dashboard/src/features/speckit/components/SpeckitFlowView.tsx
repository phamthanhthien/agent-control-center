import { useState } from 'react';
import type { FlowDefaultRow } from '@acc/server-client/browser';
import { StatusSwitch } from '@/components/common/StatusSwitch';
import { Card } from '@/components/ui/card';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { useFlowDefaultMutation } from '@/services/mutations/speckit/useFlowDefaultMutation';

const HINT: Record<string, MessageKey> = {
  specify: 'd.sd.hint_specify',
  clarify: 'd.sd.hint_clarify',
  plan: 'd.sd.hint_plan',
  tasks: 'd.sd.hint_tasks',
  implement: 'd.sd.hint_implement',
  converge: 'd.sd.hint_converge',
};

/** Spec Kit flow defaults (apps/web `SpeckitFlowView`): ACC's default switch of the six core steps. A spec can override each one. */
export function SpeckitFlowView({ rows }: { rows: FlowDefaultRow[] }) {
  const { t, rich } = useI18n();
  const change = useFlowDefaultMutation();
  const [note, setNote] = useState('');
  const set = (step: string, enabled: boolean) => {
    setNote('');
    change.mutate(
      { step, enabled },
      {
        onSuccess: (result) => setNote(result.ok ? '' : result.message),
        onError: (error) => setNote(error instanceof Error ? error.message : t('d.err.title')),
      }
    );
  };
  return (
    <div data-page="settings-speckit" className="max-w-3xl">
      <h1 className="text-xl font-semibold">{t('d.sd.title')}</h1>
      <p className="mt-1 text-[13px] text-muted-foreground">{t('d.sd.sub')}</p>
      <Card size="flat" render={<section />} className="mt-6 divide-y" aria-label={t('d.sd.steps_aria')}>
        {rows.map((row) => (
          <div key={row.step} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="mono text-[13px] font-medium">{row.step}</p>
              <p className="text-xs text-muted-foreground">{HINT[row.step] ? t(HINT[row.step] as MessageKey) : ''}</p>
            </div>
            <span className="text-xs text-muted-foreground">{row.enabled ? t('d.sf.on') : t('d.sf.off')}</span>
            <StatusSwitch
              aria-label={t('d.sd.on_by_default', { step: row.step })}
              checked={row.enabled}
              disabled={change.isPending}
              onCheckedChange={(next: boolean) => set(row.step, next)}
            />
          </div>
        ))}
      </Card>
      {note ? (
        <p className="mt-3 text-xs text-destructive" role="alert">
          {note}
        </p>
      ) : null}
      <p className="mt-4 text-xs text-muted-foreground">
        {rich('d.sd.foot', {
          db: <span className="mono">acc.db</span>,
          specify: <span className="mono">.specify/</span>,
          specs: <span className="mono">specs/</span>,
        })}
      </p>
    </div>
  );
}
