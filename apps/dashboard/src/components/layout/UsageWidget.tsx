import { AppLink as Link } from '@/components/common/AppLink';
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from '@/components/ui/sidebar';
import { UsageMeter } from '@/components/ui/usage-meter';
import { toolInfo } from '@/components/common/SessionsCommon';
import { useEnabledAgents } from '@/components/layout/EnabledAgents';
import { useLocalSetting } from '@/hooks/useLocalSetting';
import { useV } from '@/hooks/useT';
import type { SidebarUsage } from '@/services/api/types';
import { usageFacts } from '@/lib/usage-facts';
import { USAGE_BUDGET_KEY, formatTokens } from '@/lib/usage-range';

/**
 * Today's usage per AI tool, at the bottom of the sidebar. Each row shows what ACC records itself: turns, the share of
 * tool calls that failed (hidden with no tool calls) and the peak context fill (when the agent reports it). Tokens appear
 * only for a tool that reported them; nothing says "not reported" here. When the user set a daily token budget on the
 * Insights page, a bar shows today's reported tokens against it. Hidden when the sidebar is collapsed to icons.
 */
export function UsageWidget({ usage }: { usage: SidebarUsage | undefined }) {
  const v = useV();
  const agents = useEnabledAgents();
  const [stored] = useLocalSetting(USAGE_BUDGET_KEY, '');
  if (!usage) return null;
  const rows = agents.only(usage.agents, (row) => row.id).filter((row) => row.turns > 0 || row.sessions > 0 || row.tokens !== null);
  const budget = Math.floor(Number(stored));
  const reported = rows.reduce<number | null>((sum, row) => (row.tokens === null ? sum : (sum ?? 0) + row.tokens), null);
  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden" data-slot="usage-widget">
      <SidebarGroupLabel>{v('usage_today')}</SidebarGroupLabel>
      <SidebarGroupContent>
        <Link
          href="/insights"
          aria-label={v('usage_open')}
          className="grid gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
        >
          {rows.length === 0 ? <span className="text-muted-foreground">{v('usage_none')}</span> : null}
          {rows.map((row) => {
            const facts = usageFacts(row, v);
            return (
              <span key={row.id} className="grid gap-0.5" data-agent={row.id}>
                <span className="font-medium">{toolInfo(row.id)[0]}</span>
                <span className="mono text-muted-foreground">{facts.join(' · ')}</span>
              </span>
            );
          })}
          {budget > 0 && reported !== null ? (
            <UsageMeter label={v('usage_budget')} used={reported} max={budget} format={(value) => formatTokens(value) ?? '0'} className="pt-1" />
          ) : null}
        </Link>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
