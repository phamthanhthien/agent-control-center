import type { InsightsResponse } from '@acc/server-client/browser';
import type { ReactNode } from 'react';
import { Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import { formatCost, formatTokens } from '@/lib/usage-range';
import { percent } from '../lib/insights-format';

function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <StaggerItem>
      <Card size="flat" className="h-full p-4">
        <p className="lbl">{label}</p>
        <p className="mono mt-1 text-2xl font-semibold">{value}</p>
        <p className="mt-0.5 min-h-4 text-xs text-muted-foreground">{sub}</p>
      </Card>
    </StaggerItem>
  );
}

/** Sessions, turns, tool calls, edits, cost (when an agent reported one) and tokens. Tokens never read 0 when nothing was reported. */
export function InsightsKpis({ totals }: { totals: InsightsResponse['totals'] }) {
  const { t } = useI18n();
  const tokens = formatTokens(totals.tokens);
  return (
    <Stagger className={`grid gap-3 sm:grid-cols-2 ${totals.cost ? 'xl:grid-cols-6' : 'xl:grid-cols-5'}`} aria-label={t('d.in.summary')}>
      <Kpi label={t('i.k.sessions')} value={totals.sessions} />
      <Kpi label={t('i.k.turns')} value={totals.turns} />
      <Kpi label={t('i.k.tools')} value={totals.toolCalls} sub={totals.failureRate === null ? undefined : t('i.k.fail', { x: percent(totals.failureRate) })} />
      <Kpi label={t('i.k.edits')} value={totals.edits} />
      {totals.cost ? <Kpi label={t('i.k.cost')} value={<span className="text-xl">{formatCost(totals.cost)}</span>} sub={t('i.k.cost.sub')} /> : null}
      <Kpi
        label={t('i.k.tokens')}
        value={tokens ?? <span className="text-base font-medium text-muted-foreground italic">{t('i.nr')}</span>}
        sub={
          tokens === null
            ? t('i.k.tokens.none')
            : t('i.k.tokens.sub', {
                i: formatTokens(totals.inputTokens) ?? DASH,
                o: formatTokens(totals.outputTokens) ?? DASH,
                c: formatTokens(totals.cachedTokens) ?? DASH,
              })
        }
      />
    </Stagger>
  );
}
