'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import type { SearchEntry } from '@/lib/dashboard';

export type { SearchEntry };

export function CommandPalette({ entries }: { entries: SearchEntry[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  const groups = ['Navigate', 'Repos', 'Rules'] as const;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="h-8 w-64 rounded-md border bg-card px-2 text-left text-sm text-muted-foreground">
        Search
        <span className="float-right font-mono text-xs">⌘K</span>
      </button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Command palette" description="Jump to a page, repository, or rule">
        <Command>
          <CommandInput placeholder="Search pages, repos, rules" />
          <CommandList>
            <CommandEmpty>No matches.</CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group} heading={group}>
                {entries
                  .filter((entry) => entry.group === group)
                  .map((entry) => (
                    <CommandItem key={entry.href + entry.id} value={`${group} ${entry.label}`} onSelect={() => go(entry.href)}>
                      {entry.label}
                    </CommandItem>
                  ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
