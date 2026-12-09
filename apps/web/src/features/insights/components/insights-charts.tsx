'use client';

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import type { UsageGroup } from '@acc/db';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@acc/ui/components/chart';
import { formatCost, formatTokens } from '@/lib/usage-range';
import { useI } from '@/features/insights/lib/use-i';

/*
 * The charts of the Insights page. Each bar has a hover and keyboard tooltip (recharts `accessibilityLayer`: arrow keys move
 * between bars) with the exact values and the label (day, agent or repo). A figure an agent did not report reads
 * "not reported", never 0.
 */

/** The label comes from the dictionary so the tooltip follows the language. */
function useConfig(): ChartConfig {
  const i = useI();
  return { turns: { label: i('i.c.turns'), color: 'var(--primary)' } };
}

interface Point {
  key: string;
  label: string;
  turns: number;
  sessions: number;
  tokens: number | null;
  cost: UsageGroup['cost'];
}

const point = (group: UsageGroup, label = group.key): Point => ({
  key: group.key,
  label,
  turns: group.turns,
  sessions: group.sessions,
  tokens: group.tokens,
  cost: group.cost,
});

function Tooltip() {
  const i = useI();
  return (
    <ChartTooltip
      cursor={false}
      content={
        <ChartTooltipContent
          labelKey="label"
          nameKey="turns"
          footer={(row) => {
            const tokens = formatTokens((row.tokens as number | null) ?? null);
            const cost = row.cost as UsageGroup['cost'];
            return (
              <>
                <span>
                  {i('i.c.sessions')}: {String(row.sessions)}
                </span>
                <span>
                  {i('i.c.tokens')}: {tokens ?? i('i.nr')}
                </span>
                {cost ? (
                  <span>
                    {i('i.c.cost')}: {formatCost(cost)}
                  </span>
                ) : null}
              </>
            );
          }}
        />
      }
    />
  );
}

/** Turns per day. */
export function DayChart({ days }: { days: UsageGroup[] }) {
  const i = useI();
  const config = useConfig();
  const data = days.map((day) => point(day));
  return (
    <div className="px-4 pt-4 pb-2" data-chart-kind="day">
      <ChartContainer config={config} className="aspect-auto h-28 w-full" aria-label={i('i.byday')}>
        <BarChart data={data} accessibilityLayer margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="key" tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={32} />
          <Tooltip />
          <Bar dataKey="turns" fill="var(--color-turns)" radius={[3, 3, 0, 0]} />
        </BarChart>
      </ChartContainer>
    </div>
  );
}

/** Turns per agent or per repo, as horizontal bars. `labelOf` turns a group key into the text shown on the axis. */
export function GroupChart({ rows, labelOf, unit, kind }: { rows: UsageGroup[]; labelOf: (key: string) => string; unit: string; kind: 'agent' | 'repo' }) {
  const config = useConfig();
  if (rows.length === 0) return null;
  const data = rows.map((row) => point(row, labelOf(row.key)));
  return (
    <div className="px-4 pt-3 pb-1" data-chart-kind={kind}>
      <ChartContainer config={config} className="aspect-auto w-full" style={{ height: Math.max(64, data.length * 28 + 16) }} aria-label={unit}>
        <BarChart data={data} layout="vertical" accessibilityLayer margin={{ top: 0, right: 8, bottom: 0, left: 0 }}>
          <YAxis dataKey="label" type="category" tickLine={false} axisLine={false} width={96} interval={0} />
          <XAxis type="number" hide />
          <Tooltip />
          <Bar dataKey="turns" fill="var(--color-turns)" radius={3} />
        </BarChart>
      </ChartContainer>
    </div>
  );
}

/** Share of turns per agent in multi-agent sessions. */
export function ShareChart({ shares, labelOf }: { shares: { agent: string; turns: number; share: number }[]; labelOf: (agent: string) => string }) {
  const config = useConfig();
  const data = shares.map((share) => ({ key: share.agent, label: labelOf(share.agent), turns: share.turns, share: `${(share.share * 100).toFixed(1)}%` }));
  return (
    <div data-chart-kind="share">
      <ChartContainer config={config} className="aspect-auto w-full" style={{ height: Math.max(64, data.length * 28 + 16) }}>
        <BarChart data={data} layout="vertical" accessibilityLayer margin={{ top: 0, right: 8, bottom: 0, left: 0 }}>
          <YAxis dataKey="label" type="category" tickLine={false} axisLine={false} width={96} interval={0} />
          <XAxis type="number" hide />
          <ChartTooltip cursor={false} content={<ChartTooltipContent labelKey="label" footer={(row) => <span>{String(row.share)}</span>} />} />
          <Bar dataKey="turns" fill="var(--color-turns)" radius={3} />
        </BarChart>
      </ChartContainer>
    </div>
  );
}
