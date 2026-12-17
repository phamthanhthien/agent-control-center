'use client';

import { useState } from 'react';
import { ChevronsUpDownIcon, GlobeIcon } from 'lucide-react';
import { Button } from '@acc/ui/components/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@acc/ui/components/command';
import { Popover, PopoverContent, PopoverTrigger } from '@acc/ui/components/popover';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { GLOBAL_WORKSPACE, isGlobal } from '@/features/console/lib/start-target';
import type { WorkspaceOption } from '@/features/console/server/agents';
import { useV } from '@/lib/i18n/use-i18n';

/**
 * A searchable list of the registered repositories: name, short path, current branch and the number of uncommitted files. The first
 * row, Global, starts a session with no repository.
 */
export function RepoCombobox({
  id,
  workspaces,
  value,
  onChange,
}: {
  id?: string;
  workspaces: WorkspaceOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  const v = useV();
  const [open, setOpen] = useState(false);
  const current = workspaces.find((w) => w.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            className="h-auto w-full justify-between px-3 py-2 text-left font-normal"
            aria-label={v('acp_workspace')}
            data-repo-combobox
          />
        }
      >
        {isGlobal(value) ? (
          <span className="flex min-w-0 flex-col">
            <span className="flex items-center gap-1.5 truncate text-[13px] font-medium">
              <GlobeIcon className="size-3.5 shrink-0" />
              {v('acp_global')}
            </span>
            <span className="truncate text-[11px] text-muted-foreground">~/.acc/scratch</span>
          </span>
        ) : current ? (
          <span className="flex min-w-0 flex-col">
            <span className="mono truncate text-[13px] font-medium">
              <R kind="repo">{current.id}</R>
            </span>
            <span className="mono truncate text-[11px] text-muted-foreground">{current.shortPath}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">{v('acp_repo_ph')}</span>
        )}
        <ChevronsUpDownIcon className="size-4 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent className="w-[min(28rem,calc(100vw-2rem))]">
        <Command>
          <CommandInput placeholder={v('acp_repo_search')} />
          <CommandList className="max-h-72">
            <CommandEmpty>{v('acp_repo_none')}</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value={`global no repo ${v('acp_global')}`}
                data-checked={isGlobal(value)}
                data-repo-row={GLOBAL_WORKSPACE}
                onSelect={() => {
                  onChange(GLOBAL_WORKSPACE);
                  setOpen(false);
                }}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5 truncate text-[13px] font-medium">
                    <GlobeIcon className="size-3.5 shrink-0" />
                    {v('acp_global')}
                  </span>
                  <span className="line-clamp-2 text-[11px] text-muted-foreground">{v('acp_global_hint')}</span>
                </span>
              </CommandItem>
            </CommandGroup>
            <CommandGroup>
              {workspaces.map((w) => (
                <CommandItem
                  key={w.id}
                  value={`${w.id} ${w.path} ${w.branch ?? ''}`}
                  data-checked={w.id === value}
                  data-repo-row={w.id}
                  onSelect={() => {
                    onChange(w.id);
                    setOpen(false);
                  }}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="mono truncate text-[13px] font-medium">
                      <R kind="repo">{w.id}</R>
                    </span>
                    <span className="mono truncate text-[11px] text-muted-foreground">{w.shortPath}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5 text-[11px] text-muted-foreground">
                    {w.branch ? (
                      <span className="mono inline-flex max-w-32 items-center gap-1 truncate">
                        <Icon n="gitbranch" className="size-3" />
                        {w.branch}
                      </span>
                    ) : null}
                    {w.dirty ? <span>{v('acp_wt_dirty', { n: w.dirty })}</span> : w.dirty === 0 ? <span>{v('acp_wt_clean')}</span> : null}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
