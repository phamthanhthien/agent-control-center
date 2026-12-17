import { useState } from 'react';
import { Icon } from '@/components/common/Icon';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import type { AgentRow } from '../lib/agent-rows';
import type { AgentStatus } from '../lib/agent-status';
import { AgentIcon } from './AgentBadge';

const STATUS_KEY: Record<AgentStatus, MessageKey> = {
  joined: 'v.acp_as_joined',
  not_joined: 'v.acp_as_not_joined',
  not_installed: 'v.acp_as_not_installed',
  off: 'v.acp_as_off',
};

/**
 * The agent picker of the composer: icon, name and a chevron on the button, and a list of every agent with its status and model.
 * An agent that cannot start (not installed, off) is listed and cannot be picked.
 */
export function AgentSelect({ rows, value, onChange, disabled }: { rows: AgentRow[]; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const { t } = useI18n();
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
            aria-label={t('v.acp_agent_pick')}
            data-agent-select
            className="max-w-48 gap-1.5 px-2 text-[12px]"
          />
        }
      >
        {current ? <AgentIcon agent={current.id} /> : null}
        <span className="min-w-0 truncate">{current?.label ?? t('v.acp_agent_pick')}</span>
        <Icon n="chevd" className="size-3.5 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-80 max-w-[calc(100vw-2rem)]">
        <Command>
          <CommandList className="max-h-80">
            <CommandEmpty>{t('v.acp_no_agents')}</CommandEmpty>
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
                      <span className={cn('text-[11px] whitespace-normal text-muted-foreground')}>{t(STATUS_KEY[row.status])}</span>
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
