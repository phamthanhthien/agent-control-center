'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList, CommandShortcut, CommandTextInput } from '@acc/ui/components/command';
import { Dialog, DialogContent, DialogTitle } from '@acc/ui/components/dialog';
import { Icon } from '@/components/common/icon';
import { useT } from '@/lib/i18n/use-i18n';
import { R } from '@/components/common/redact';
import type { SearchEntry } from '@/lib/server/dashboard';

export type { SearchEntry };

const GROUPS: SearchEntry['group'][] = ['k_page', 'k_rule', 'k_skill', 'k_prompt', 'k_agent', 'k_ws', 'k_session'];

/** Rows of the palette list. Shared with the static frame on /search (keep non-cmdk markup there). */
export function PaletteList({ entries, query, sel, onPick }: { entries: SearchEntry[]; query: string; sel: number; onPick?: (href: string) => void }) {
  const t = useT();
  const rows = filterEntries(entries, query, t);
  if (rows.length === 0) return <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">{t('pal_empty')}</p>;
  return (
    <>
      {rows.map((r, i) => {
        const head = i === 0 || rows[i - 1]?.group !== r.group ? <p className="lbl px-3 pt-3 pb-1">{t(r.group)}</p> : null;
        return (
          <span key={r.href + r.label} className="contents">
            {head}
            <a
              href={r.href}
              role="option"
              aria-selected={i === sel}
              onClick={(e) => {
                if (!onPick) return;
                e.preventDefault();
                onPick(r.href);
              }}
              className="flex items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-accent aria-selected:bg-accent"
            >
              <Icon n={r.icon} className="text-muted-foreground" />
              <span className={`${r.group === 'k_page' ? '' : 'mono'} flex-1 truncate`}>
                {r.group === 'k_page' ? t(r.label) : r.group === 'k_ws' ? <R kind="repo">{r.label}</R> : r.label}
              </span>
              <span className="text-xs text-muted-foreground">
                <R>{r.meta}</R>
              </span>
            </a>
          </span>
        );
      })}
    </>
  );
}

function filterEntries(entries: SearchEntry[], query: string, t: (k: string) => string) {
  const q = query.toLowerCase();
  return entries.filter((r) => !q || (r.group === 'k_page' ? t(r.label) : r.label).toLowerCase().includes(q));
}

function entryLabel(entry: SearchEntry, t: (k: string) => string) {
  return entry.group === 'k_page' ? t(entry.label) : entry.label;
}

export function CommandPalette({ entries }: { entries: SearchEntry[] }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const byGroup = useMemo(() => {
    const map = new Map<SearchEntry['group'], SearchEntry[]>();
    for (const group of GROUPS) map.set(group, []);
    for (const entry of entries) map.get(entry.group)?.push(entry);
    return map;
  }, [entries]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  return (
    <>
      <Button
        type="button"
        id="acc-pal-open"
        variant="secondary"
        onClick={() => setOpen(true)}
        className="mx-auto w-full max-w-sm min-w-0 justify-start font-normal text-muted-foreground"
      >
        <Icon n="search" />
        <span className="truncate">{t('search_ph')}</span>
        <span className="kbd ml-auto">⌘K</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          className="top-[12vh] w-[min(36rem,92vw)] max-w-none translate-y-0 gap-0 overflow-hidden rounded-xl border bg-popover p-0 text-popover-foreground shadow-lg ring-0 sm:max-w-none"
        >
          <DialogTitle className="sr-only">{t('search')}</DialogTitle>
          <Command className="rounded-none bg-transparent p-0" loop>
            <div className="flex items-center gap-2 border-b px-3">
              <Icon n="search" className="text-muted-foreground" />
              <CommandTextInput id="acc-pal-q" placeholder={t('pal_ph')} aria-label={t('search')} autoComplete="off" />
              <span className="kbd">Esc</span>
            </div>
            <CommandList id="acc-pal-list" className="max-h-80 pb-2">
              <CommandEmpty className="px-3 py-6 text-[13px] text-muted-foreground">{t('pal_empty')}</CommandEmpty>
              {GROUPS.map((group) => {
                const rows = byGroup.get(group) ?? [];
                if (!rows.length) return null;
                return (
                  <CommandGroup
                    key={group}
                    heading={t(group)}
                    className="**:[[cmdk-group-heading]]:lbl p-0 **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:pt-3 **:[[cmdk-group-heading]]:pb-1"
                  >
                    {rows.map((r) => (
                      <CommandItem
                        key={r.href + r.label}
                        value={`${entryLabel(r, t)} ${r.meta} ${r.href}`}
                        onSelect={() => go(r.href)}
                        className="gap-2 rounded-none px-3 py-1.5 text-[13px] data-selected:bg-accent"
                      >
                        <Icon n={r.icon} className="text-muted-foreground" />
                        <span className={`${r.group === 'k_page' ? '' : 'mono'} flex-1 truncate`}>
                          {r.group === 'k_page' ? t(r.label) : r.group === 'k_ws' ? <R kind="repo">{r.label}</R> : r.label}
                        </span>
                        <CommandShortcut className="tracking-normal text-muted-foreground">
                          <R>{r.meta}</R>
                        </CommandShortcut>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                );
              })}
            </CommandList>
            <div className="border-t bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">{t('pal_hint')}</div>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}
