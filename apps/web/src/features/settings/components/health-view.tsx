'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { Button } from '@acc/ui/components/button';
import { Card } from '@acc/ui/components/card';
import { Icon } from '@/components/common/icon';
import { useT, useV } from '@/lib/i18n/use-i18n';
import { Tip } from '@/components/common/tip';
import { R } from '@/components/common/redact';
import { Ago } from '@/components/common/repo-common';
import { runDoctor } from '@/lib/server/actions';
import type { HealthData, HealthLevel } from '@/lib/server/health';

const MARK: Record<HealthLevel, { icon: 'check' | 'alert' | 'x'; cls: string }> = {
  ok: { icon: 'check', cls: 'text-synced' },
  warn: { icon: 'alert', cls: 'text-drift' },
  fail: { icon: 'x', cls: 'text-error' },
};

/** Settings › Health: the checks of `acc doctor`, plus four counters. */
/** `needsSetup`: no registered machine or no workspace yet, so the page points to the onboarding wizard. */
export function HealthView({ initial, nowMs, machine, needsSetup = false }: { initial: HealthData; nowMs: number; machine: string; needsSetup?: boolean }) {
  const v = useV();
  const t = useT();
  const [health, setHealth] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const bad = health.counts.warn + health.counts.fail;
  return (
    <div data-page="health" className="max-w-4xl">
      <h1 className="text-xl font-semibold">{v('he_title')}</h1>
      <p className="mt-1 text-[13px] text-muted-foreground">{v('he_sub')}</p>

      {needsSetup ? (
        <Card size="flat" data-testid="health-setup" className="mt-6 flex items-center gap-4 border-primary/40 bg-primary/5 p-5">
          <span className="grid size-10 place-items-center rounded-full bg-primary/15 text-primary">
            <Icon n="flag" />
          </span>
          <div className="flex-1">
            <p className="font-medium">{t('he_setup_title')}</p>
            <p className="text-[13px] text-muted-foreground">{t('he_setup_sub')}</p>
          </div>
          <Button render={<Link href="/settings/onboarding" />} nativeButton={false}>
            {t('he_setup_cta')}
          </Button>
        </Card>
      ) : null}

      <Card size="flat" className="mt-6 flex items-center gap-4 p-5">
        <span className={`grid size-10 place-items-center rounded-full ${bad ? 'bg-error/15 text-error' : 'bg-synced/15 text-synced'}`}>
          <Icon n={bad ? 'alert' : 'check'} />
        </span>
        <div className="flex-1">
          <p className="font-medium">{bad === 0 ? v('he_ok') : bad === 1 ? v('he_warn_one') : v('he_warn_n', { n: bad })}</p>
          <p className="text-[13px] text-muted-foreground">
            <span className="mono">
              <R kind="machine">{machine}</R>
            </span>{' '}
            · {v('he_ran', { ago: '' }).trim()} <Ago iso={health.ranAt} nowMs={nowMs} />
          </p>
        </div>
        <Tip raw="acc doctor">
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const result = await runDoctor();
                if (result.health) {
                  setHealth(result.health);
                  setError(null);
                } else setError(result.message);
              })
            }
          >
            <Icon n="refresh" className={pending ? 'animate-spin' : ''} />
            {v('he_run')}
          </Button>
        </Tip>
      </Card>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-error">
          {error}
        </p>
      ) : null}

      <div className="mt-4 grid grid-cols-4 gap-4">
        {(
          [
            ['he_k_ws', health.facts.workspaces],
            ['he_k_sess', health.facts.sessionsToday],
            ['he_k_mcp', health.facts.mcpCallsToday],
            ['he_k_drift', health.facts.openDrift],
          ] as const
        ).map(([key, value]) => (
          <Card size="flat" key={key} className="p-4">
            <p className="lbl">{v(key)}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
          </Card>
        ))}
      </div>

      <Card size="flat" className="mt-4 divide-y">
        {health.checks.length === 0 ? (
          <p className="px-5 py-6 text-center text-[13px] text-muted-foreground">{v('he_none')}</p>
        ) : (
          health.checks.map((check, index) => (
            <div key={`${index}:${check.text}`} className="flex items-start gap-3 px-5 py-3">
              <span className={`mt-0.5 ${MARK[check.level].cls}`}>
                <Icon n={MARK[check.level].icon} />
              </span>
              <span className="sr-only">{v(check.level === 'ok' ? 'he_level_ok' : check.level === 'warn' ? 'he_level_warn' : 'he_level_fail')}</span>
              <p className="flex-1 text-[13px] break-words">
                <R>{check.text}</R>
              </p>
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
