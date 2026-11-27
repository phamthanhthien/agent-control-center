'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Dialog, DialogContent, DialogTitle } from '@acc/ui/components/dialog';
import { Icon } from '@/components/acc/icon';
import { useT } from '@/components/acc/i18n';
import { R } from '@/components/acc/redact';
import type { SearchEntry } from '@/lib/dashboard';

export type { SearchEntry };

/** Rows of the palette list (shell.js paletteMarkup). Shared with the static frame on /search. */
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

export function CommandPalette({ entries }: { entries: SearchEntry[] }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => filterEntries(entries, query, t), [entries, query, t]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setQuery('');
        setSel(0);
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
        onClick={() => {
          setQuery('');
          setSel(0);
          setOpen(true);
        }}
        className="mx-auto w-full max-w-sm min-w-0 justify-start font-normal text-muted-foreground"
      >
        <Icon n="search" />
        <span className="truncate">{t('search_ph')}</span>
        <span className="kbd ml-auto">⌘K</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          initialFocus={input}
          className="top-[12vh] w-[min(36rem,92vw)] max-w-none translate-y-0 gap-0 overflow-hidden rounded-xl border bg-popover p-0 text-popover-foreground shadow-lg ring-0 sm:max-w-none"
        >
          <DialogTitle className="sr-only">{t('search')}</DialogTitle>
          <div className="flex items-center gap-2 border-b px-3">
            <Icon n="search" className="text-muted-foreground" />
            <input
              ref={input}
              id="acc-pal-q"
              className="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              placeholder={t('pal_ph')}
              value={query}
              aria-label={t('search')}
              autoComplete="off"
              onChange={(e) => {
                setQuery(e.target.value);
                setSel(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSel((s) => Math.min(s + 1, rows.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSel((s) => Math.max(s - 1, 0));
                } else if (e.key === 'Enter' && rows[sel]) {
                  go(rows[sel].href);
                }
              }}
            />
            <span className="kbd">Esc</span>
          </div>
          <div id="acc-pal-list" role="listbox" className="max-h-80 overflow-auto pb-2">
            <PaletteList entries={entries} query={query} sel={sel} onPick={go} />
          </div>
          <div className="border-t bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">{t('pal_hint')}</div>
        </DialogContent>
      </Dialog>
    </>
  );
}
