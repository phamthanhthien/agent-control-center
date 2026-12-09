'use client';

import * as React from 'react';
import * as RechartsPrimitive from 'recharts';
import { cn } from 'cn';

/** shadcn chart: a themed container plus a tooltip that reads colours and labels from a `ChartConfig`. */

export type ChartConfig = {
  [key: string]: { label?: React.ReactNode; icon?: React.ComponentType; color?: string };
};

type ChartContextProps = { config: ChartConfig };

const ChartContext = React.createContext<ChartContextProps | null>(null);

function useChart() {
  // Outside a container (a tooltip rendered on its own) the config is empty and the series name is the label.
  return React.useContext(ChartContext) ?? { config: {} };
}

function ChartContainer({
  id,
  className,
  children,
  config,
  ...props
}: React.ComponentProps<'div'> & {
  config: ChartConfig;
  children: React.ComponentProps<typeof RechartsPrimitive.ResponsiveContainer>['children'];
}) {
  const uniqueId = React.useId();
  const chartId = `chart-${id ?? uniqueId.replace(/:/g, '')}`;
  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-slot="chart"
        data-chart={chartId}
        className={cn(
          "flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border/50 [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted/50 [&_.recharts-surface]:outline-hidden [&_.recharts-wrapper]:outline-hidden",
          className
        )}
        {...props}
      >
        <ChartStyle id={chartId} config={config} />
        <RechartsPrimitive.ResponsiveContainer>{children}</RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

/** Defines `--color-<key>` for every entry of the config that has a colour. */
function ChartStyle({ id, config }: { id: string; config: ChartConfig }) {
  const colored = Object.entries(config).filter(([, item]) => item.color);
  if (colored.length === 0) return null;
  return (
    <style
      dangerouslySetInnerHTML={{
        __html: `[data-chart=${id}] {\n${colored.map(([key, item]) => `  --color-${key}: ${item.color};`).join('\n')}\n}`,
      }}
    />
  );
}

const ChartTooltip = RechartsPrimitive.Tooltip;

type TooltipItem = {
  dataKey?: string | number;
  name?: string | number;
  value?: number | string | null;
  color?: string;
  payload?: Record<string, unknown> & { fill?: string };
};

function ChartTooltipContent({
  active,
  payload,
  className,
  label,
  labelFormatter,
  formatter,
  hideLabel = false,
  footer,
  nameKey,
  labelKey,
}: {
  active?: boolean;
  payload?: TooltipItem[];
  label?: React.ReactNode;
  className?: string;
  labelFormatter?: (label: React.ReactNode, payload: TooltipItem[]) => React.ReactNode;
  /** Text for one row; return null to fall back to the number. Lets a chart print "not reported" instead of a zero. */
  formatter?: (value: number | string | null | undefined, name: string, item: TooltipItem) => React.ReactNode;
  hideLabel?: boolean;
  /** Extra lines under the rows, built from the hovered data point (a value the chart does not plot). */
  footer?: (point: Record<string, unknown>) => React.ReactNode;
  nameKey?: string;
  labelKey?: string;
}) {
  const { config } = useChart();
  if (!active || !payload?.length) return null;
  const first = payload[0];
  const keyOf = (item: TooltipItem) => String(nameKey ?? item.name ?? item.dataKey ?? 'value');
  const heading = (() => {
    if (hideLabel) return null;
    const raw = labelKey && first?.payload ? (first.payload[labelKey] as React.ReactNode) : label;
    const text = typeof raw === 'string' && config[raw]?.label ? config[raw].label : raw;
    return labelFormatter ? labelFormatter(text, payload) : text;
  })();
  return (
    <div
      data-slot="chart-tooltip"
      className={cn('grid min-w-32 items-start gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl', className)}
    >
      {heading ? <div className="font-medium">{heading}</div> : null}
      <div className="grid gap-1.5">
        {payload.map((item, index) => {
          const key = keyOf(item);
          const entry = config[key];
          const color = item.payload?.fill ?? item.color;
          const shown = formatter ? formatter(item.value, key, item) : null;
          return (
            <div key={`${key}-${index}`} className="flex w-full items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} aria-hidden />
              <span className="flex flex-1 items-center justify-between gap-4 leading-none">
                <span className="text-muted-foreground">{entry?.label ?? item.name}</span>
                <span className="font-mono font-medium text-foreground tabular-nums">
                  {shown ?? (typeof item.value === 'number' ? item.value.toLocaleString() : (item.value ?? '—'))}
                </span>
              </span>
            </div>
          );
        })}
      </div>
      {footer && first?.payload ? <div className="grid gap-1 border-t border-border/50 pt-1.5 text-muted-foreground">{footer(first.payload)}</div> : null}
    </div>
  );
}

export { ChartContainer, ChartStyle, ChartTooltip, ChartTooltipContent };
