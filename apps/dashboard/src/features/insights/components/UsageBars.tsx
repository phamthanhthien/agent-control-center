import type { InsightsResponse } from '@acc/server-client/browser';
import { useI18n } from '@/hooks/useI18n';
import { formatCost, formatTokens } from '@/lib/usage-range';
import { barPercent } from '../lib/insights-format';

type Group = InsightsResponse['byDay'][number];

/** A bar of the charts is a list item with the exact values in its text, so keyboard and screen reader users get them too. */
function detail(group: Group, label: string, t: ReturnType<typeof useI18n>['t']): string {
  const tokens = formatTokens(group.tokens) ?? t('i.nr');
  const cost = group.cost ? `, ${t('i.c.cost')}: ${formatCost(group.cost)}` : '';
  return `${label}: ${group.turns} ${t('i.c.turns')}, ${group.sessions} ${t('i.c.sessions')}, ${t('i.c.tokens')}: ${tokens}${cost}`;
}

/** Turns per day as columns; a day with no turn stays a flat tick. The label of each column is its date. */
export function DayBars({ days }: { days: Group[] }) {
  const { t } = useI18n();
  const max = Math.max(0, ...days.map((day) => day.turns));
  if (days.length === 0) return null;
  return (
    <ul className="flex h-32 items-end gap-0.5 px-4 pt-4 pb-2" aria-label={t('i.byday')}>
      {days.map((day) => (
        <li key={day.key} className="group relative flex h-full min-w-0 flex-1 items-end" title={detail(day, day.key, t)}>
          <span className="block w-full rounded-t-sm bg-primary/70 group-hover:bg-primary" style={{ height: `${Math.max(barPercent(day.turns, max), 1)}%` }} />
          <span className="sr-only">{detail(day, day.key, t)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Turns per group (agent or repo) as horizontal bars, largest first as the server sent them. */
export function GroupBars({ rows, labelOf, label }: { rows: Group[]; labelOf: (key: string) => string; label: string }) {
  const { t } = useI18n();
  const max = Math.max(0, ...rows.map((row) => row.turns));
  if (rows.length === 0) return null;
  return (
    <ul className="space-y-1.5 px-4 pt-3 pb-2" aria-label={label}>
      {rows.map((row) => (
        <li key={row.key} className="flex items-center gap-3 text-xs" title={detail(row, labelOf(row.key), t)}>
          <span className="w-28 shrink-0 truncate">{labelOf(row.key)}</span>
          <span className="h-2 flex-1 rounded-full bg-muted">
            <span className="block h-2 rounded-full bg-primary/70" style={{ width: `${barPercent(row.turns, max)}%` }} />
          </span>
          <span className="mono w-10 shrink-0 text-right tabular-nums">{row.turns}</span>
          <span className="sr-only">{detail(row, labelOf(row.key), t)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Share of turns per agent in sessions where several agents took turns. */
export function ShareBars({ shares, labelOf }: { shares: InsightsResponse['multiAgent']['shares']; labelOf: (agent: string) => string }) {
  return (
    <ul className="space-y-1.5">
      {shares.map((share) => (
        <li key={share.agent} className="flex items-center gap-3 text-xs">
          <span className="w-28 shrink-0 truncate">{labelOf(share.agent)}</span>
          <span className="h-2 flex-1 rounded-full bg-muted">
            <span className="block h-2 rounded-full bg-primary/70" style={{ width: `${Math.round(share.share * 100)}%` }} />
          </span>
          <span className="mono w-16 shrink-0 text-right tabular-nums">
            {Math.round(share.share * 100)}% {'\u00b7'} {share.turns}
          </span>
        </li>
      ))}
    </ul>
  );
}
