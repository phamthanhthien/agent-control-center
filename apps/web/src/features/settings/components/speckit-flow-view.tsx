'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { StatusSwitch } from '@/components/common/status-switch';
import { setFlowDefaultSwitch } from '@/lib/server/actions';
import type { FlowDefaultRow } from '@/features/settings/server/speckit-defaults';
import { Card } from '@acc/ui/components/card';

const HINT: Record<string, string> = {
  specify: 'Write the spec from a description.',
  clarify: 'Ask the open questions before planning.',
  plan: 'Technical plan and design files.',
  tasks: 'Break the plan into tasks.',
  implement: 'Build the tasks.',
  converge: 'Check the result against the spec and add follow-up tasks.',
};

/** Settings › Spec Kit flow: ACC's default switch of the six core steps. A spec can override each one. */
export function SpeckitFlowView({ rows }: { rows: FlowDefaultRow[] }) {
  const router = useRouter();
  const [state, setState] = useState(() => Object.fromEntries(rows.map((row) => [row.step, row.enabled])));
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const change = (step: string, enabled: boolean) => {
    const before = state[step] ?? true;
    setState((current) => ({ ...current, [step]: enabled }));
    setNote('');
    start(async () => {
      const result = await setFlowDefaultSwitch({ step, enabled });
      if (!result.ok) {
        setState((current) => ({ ...current, [step]: before }));
        setNote(result.message);
      }
      router.refresh();
    });
  };
  return (
    <div data-page="settings-speckit" className="max-w-3xl">
      <h1 className="text-xl font-semibold">Spec Kit flow</h1>
      <p className="mt-1 text-[13px] text-muted-foreground">
        Which of the six Spec Kit steps a spec uses by default. The order is fixed. A spec can switch a step the other way on its own screen; a spec with its
        own choice keeps it when you change a default here.
      </p>
      <Card size="flat" render={<section />} className="mt-6 divide-y" aria-label="Default steps">
        {rows.map((row) => (
          <div key={row.step} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="mono text-[13px] font-medium">{row.step}</p>
              <p className="text-xs text-muted-foreground">{HINT[row.step]}</p>
            </div>
            <span className="text-xs text-muted-foreground">{state[row.step] ? 'on' : 'off'}</span>
            <StatusSwitch
              aria-label={`${row.step} on by default`}
              checked={state[row.step] ?? true}
              disabled={pending}
              onCheckedChange={(next: boolean) => change(row.step, next)}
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
        These are ACC defaults, stored in <span className="mono">acc.db</span>. They are not written to Spec Kit, to <span className="mono">.specify/</span> or
        to <span className="mono">specs/</span>. Extensions are on unless you switch them off on a spec.
      </p>
    </div>
  );
}
