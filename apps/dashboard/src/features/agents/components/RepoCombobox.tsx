import { useState } from 'react';
import type { AcpWorkspaceOption } from '@acc/server-client/browser';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useI18n } from '@/hooks/useI18n';
import { GLOBAL_WORKSPACE, isGlobal } from '../lib/start-target';

/**
 * A searchable list of the registered repositories: name, short path, branch and uncommitted files. The first row, Global,
 * starts a session with no repository (apps/web `RepoCombobox`).
 */
export function RepoCombobox({
  id,
  workspaces,
  value,
  onChange,
}: {
  id?: string;
  workspaces: AcpWorkspaceOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const current = workspaces.find((w) => w.id === value);
  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            className="h-auto w-full justify-between px-3 py-2 text-left font-normal"
            aria-label={t('v.acp_workspace')}
            data-repo-combobox
          />
        }
      >
        {isGlobal(value) ? (
          <span className="flex min-w-0 flex-col">
            <span className="flex items-center gap-1.5 truncate text-[13px] font-medium">
              <Icon n="globe" className="size-3.5" />
              {t('v.acp_global')}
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
          <span className="text-muted-foreground">{t('v.acp_repo_ph')}</span>
        )}
        <Icon n="chevd" className="size-4 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent className="w-[min(28rem,calc(100vw-2rem))]">
        <Command>
          <CommandInput placeholder={t('v.acp_repo_search')} />
          <CommandList className="max-h-72">
            <CommandEmpty>{t('v.acp_repo_none')}</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value={`global no repo ${t('v.acp_global')}`}
                data-checked={isGlobal(value)}
                data-repo-row={GLOBAL_WORKSPACE}
                onSelect={() => pick(GLOBAL_WORKSPACE)}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5 truncate text-[13px] font-medium">
                    <Icon n="globe" className="size-3.5" />
                    {t('v.acp_global')}
                  </span>
                  <span className="line-clamp-2 text-[11px] text-muted-foreground">{t('v.acp_global_hint')}</span>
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
                  onSelect={() => pick(w.id)}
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
                    {w.dirty ? <span>{t('v.acp_wt_dirty', { n: w.dirty })}</span> : w.dirty === 0 ? <span>{t('v.acp_wt_clean')}</span> : null}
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
