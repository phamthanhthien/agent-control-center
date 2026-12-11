'use client';

import { useState } from 'react';
import { ChevronDownIcon } from 'lucide-react';
import { Button } from '@acc/ui/components/button';
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from '@acc/ui/components/command';
import { Popover, PopoverContent, PopoverTrigger } from '@acc/ui/components/popover';
import { cn } from '@acc/ui/lib/utils';
import { Icon } from '@/components/common/icon';
import { toolInfo } from '@/components/common/sessions-common';
import type { AgentOption, ParticipantInfo } from '@/features/console/server/agents';
import { agentStatus, type AgentStatus } from '@/features/console/lib/agent-status';
import { useV } from '@/lib/i18n/use-i18n';
import { targetOfAgent } from '@/lib/agents';
import type { V4Key } from '@/lib/i18n/v4';

const STATUS_KEY: Record<AgentStatus, V4Key> = {
  joined: 'acp_as_joined',
  not_joined: 'acp_as_not_joined',
  not_installed: 'acp_as_not_installed',
  off: 'acp_as_off',
};

export interface AgentRow {
  id: string;
  label: string;
  status: AgentStatus;
  /** The model the agent answers with, when known (only an agent that took part has one). */
  model: string | null;
  /** Why it cannot start, shown as a tooltip. */
  problem: string | null;
}

/** The rows of the picker: the agents that can start, the ones that took part, and the ones that are off in Settings. */
export function agentRows(agents: AgentOption[], offAgents: AgentOption[], participants: ParticipantInfo[]): AgentRow[] {
  const taken = new Map(participants.map((p) => [p.agent, p]));
  const rows: AgentRow[] = [...agents, ...offAgents].map((a) => {
    const p = taken.get(a.id);
    return {
      id: a.id,
      label: a.label,
      status: agentStatus({ off: a.off, problem: a.problem, joined: Boolean(p) }),
      model: p?.model ?? null,
      problem: a.problem,
    };
  });
  // An agent that took part but is not in the lists any more (its tool was removed) stays visible.
  for (const p of participants)
    if (!rows.some((r) => r.id === p.agent)) rows.push({ id: p.agent, label: p.label, status: 'joined', model: p.model, problem: null });
  return rows;
}

export function AgentIcon({ agent, className }: { agent: string; className?: string }) {
  const [, icon] = toolInfo(targetOfAgent(agent));
  return <Icon n={icon} className={cn('shrink-0', className)} />;
}

/**
 * The agent picker: icon, name and a chevron on the button, and a searchable list of every agent with its status and model. The
 * selected one has a check. An agent that cannot start (not installed, off) is listed and cannot be picked.
 */
export function AgentSelect({
  rows,
  value,
  onChange,
  disabled,
  className,
  align = 'start',
}: {
  rows: AgentRow[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  className?: string;
  align?: 'start' | 'end';
}) {
  const v = useV();
  const [open, setOpen] = useState(false);
  const current = rows.find((r) => r.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="compact"
            disabled={disabled || rows.length === 0}
            aria-label={v('acp_agent_pick')}
            data-agent-select
            className={cn('max-w-48 gap-1.5 px-2 text-[12px]', className)}
          />
        }
      >
        {current ? <AgentIcon agent={current.id} /> : null}
        <span className="min-w-0 truncate">{current?.label ?? v('acp_agent_pick')}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent align={align} side="top" className="w-80 max-w-[calc(100vw-2rem)]">
        <Command>
          <CommandList className="max-h-80">
            <CommandEmpty>{v('acp_no_agents')}</CommandEmpty>
            <CommandGroup>
              {rows.map((row) => {
                const blocked = row.status === 'off' || row.status === 'not_installed';
                return (
                  <CommandItem
                    key={row.id}
                    value={`${row.label} ${row.id}`}
                    disabled={blocked}
                    data-checked={row.id === value}
                    title={row.problem ?? undefined}
                    data-agent-row={row.id}
                    onSelect={() => {
                      onChange(row.id);
                      setOpen(false);
                    }}
                  >
                    <AgentIcon agent={row.id} className="mt-0.5 self-start" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium">{row.label}</span>
                        {row.model ? <span className="mono truncate text-[11px] text-muted-foreground">{row.model}</span> : null}
                      </span>
                      <span className="text-[11px] whitespace-normal text-muted-foreground">{v(STATUS_KEY[row.status])}</span>
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
