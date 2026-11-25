'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { TooltipProvider } from '@acc/ui/components/tooltip';
import { Dialog, DialogContent, DialogTitle } from '@acc/ui/components/dialog';
import { PageTransition } from '@/components/animate-ui/components/page-transition';
import { Icon, type IconName } from '@/components/acc/icon';
import { useT } from '@/components/acc/i18n';
import { NAV, routeMeta } from '@/components/acc/nav';
import { R, RedactNamesProvider } from '@/components/acc/redact';
import { usePrefs } from '@/lib/prefs';

export type ShellMachine = { id: string; platform: string; current: boolean };

function subscribeHash(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function useHash() {
  return useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => ''
  );
}

/** App shell from docs/design/mockups/shell.js: aside#nav (w-58), header#top (h-13), main#main. */
export function Shell({
  children,
  palette,
  driftCount,
  machines,
  rulesVersion,
  workspaceIds = [],
  machineNames,
}: {
  children: React.ReactNode;
  palette: React.ReactNode;
  driftCount: number;
  machines: ShellMachine[];
  rulesVersion: string | null;
  workspaceIds?: string[];
  machineNames?: string[];
}) {
  const t = useT();
  const machineIds = useMemo(() => machineNames ?? machines.map((m) => m.id), [machineNames, machines]);
  return (
    <RedactNamesProvider workspaces={workspaceIds} machines={machineIds}>
      <TooltipProvider delay={150} closeDelay={100}>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-md focus:bg-primary focus:px-3 focus:py-1.5 focus:text-primary-foreground"
        >
          {t('skip')}
        </a>
        <div className="flex h-screen overflow-hidden">
          <aside id="nav" className="flex w-58 shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar" aria-label="Primary">
            <Sidebar driftCount={driftCount} />
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <header id="top" className="flex h-13 shrink-0 items-center gap-3 border-b px-6">
              <TopBar palette={palette} machines={machines} rulesVersion={rulesVersion} />
            </header>
            <main id="main" className="flex-1 overflow-auto p-6">
              <Suspense fallback={<>{children}</>}>
                <Frame>{children}</Frame>
              </Suspense>
            </main>
          </div>
        </div>
        <Shortcuts />
      </TooltipProvider>
    </RedactNamesProvider>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <PageTransition effect="fade" pageKey={pathname}>
      {children}
    </PageTransition>
  );
}

function Sidebar({ driftCount }: { driftCount: number }) {
  return (
    <Suspense fallback={<SidebarBody driftCount={driftCount} parent="" />}>
      <SidebarRoute driftCount={driftCount} />
    </Suspense>
  );
}

function SidebarRoute({ driftCount }: { driftCount: number }) {
  return <SidebarBody driftCount={driftCount} parent={routeMeta(usePathname()).parent} />;
}

function SidebarBody({ driftCount, parent }: { driftCount: number; parent: string }) {
  const t = useT();
  return (
    <>
      <div className="flex h-13 shrink-0 items-center gap-2 border-b border-sidebar-border px-4">
        <span className="grid size-6 place-items-center rounded-md bg-primary text-xs font-bold text-primary-foreground">A</span>
        <b className="text-sm">Agent Control Center</b>
      </div>
      <nav className="flex-1 space-y-3 overflow-y-auto p-2" aria-label="Primary">
        {NAV.map(([group, items]) => (
          <div key={group}>
            <p className="lbl px-2 pb-1">{t(`g_${group}`)}</p>
            <div className="space-y-0.5">
              {items.map(([key, href, icon]) => (
                <Link key={key} className="navi" href={href} aria-current={key === parent ? 'page' : undefined}>
                  <Icon n={icon} />
                  <span className="flex-1">{t(key)}</span>
                  {key === 'workspaces' && driftCount > 0 ? <span className="chip st-drift">{driftCount}</span> : null}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="shrink-0 border-t border-sidebar-border p-3 text-xs text-muted-foreground">
        <p className="mono">127.0.0.1:3737</p>
        <p>{t('local_mode')}</p>
      </div>
    </>
  );
}

function Crumbs() {
  const t = useT();
  const pathname = usePathname();
  const hash = useHash();
  const meta = routeMeta(pathname, hash);
  const label = (k: string) => t(k);
  const sep = <Icon n="chev" className="size-3.5 shrink-0" />;
  return (
    <nav id="acc-crumbs" aria-label="Breadcrumb" className="flex min-w-0 shrink-0 items-center gap-1 text-[13px] text-muted-foreground">
      <Link href="/" className="hover:text-foreground hover:underline">
        ACC
      </Link>
      {meta.trail.map(([k, href]) => (
        <span key={k} className="contents">
          {sep}
          <Link href={href} className="whitespace-nowrap hover:text-foreground hover:underline">
            {label(k)}
          </Link>
        </span>
      ))}
      {sep}
      <span className="truncate text-foreground" aria-current="page">
        {meta.titleIsKey ? label(meta.title) : meta.redactTitle ? <R kind="repo">{meta.title}</R> : meta.title}
      </span>
    </nav>
  );
}

function TopBar({ palette, machines, rulesVersion }: { palette: React.ReactNode; machines: ShellMachine[]; rulesVersion: string | null }) {
  const t = useT();
  const [prefs, setPrefs] = usePrefs();
  const current = machines.find((m) => m.current) ?? machines[0];
  const themeBtn = (v: string, icon: IconName) => (
    <button
      key={v}
      type="button"
      data-theme={v}
      aria-pressed={prefs.theme === v}
      onClick={() => setPrefs({ theme: v })}
      className="grid h-7 w-7 place-items-center rounded-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={t(v)}
      title={t(v)}
    >
      <Icon n={icon} />
    </button>
  );
  const langBtn = (l: 'en' | 'vi') => (
    <button
      key={l}
      type="button"
      data-lang={l}
      aria-current={prefs.locale === l ? 'true' : undefined}
      className="langb"
      onClick={() => setPrefs({ locale: l })}
    >
      {l.toUpperCase()}
    </button>
  );
  const redactLabel = prefs.redact ? t('redact_on') : t('redact_off');
  return (
    <>
      <Suspense fallback={<nav aria-label="Breadcrumb" className="min-w-0 shrink-0" />}>
        <Crumbs />
      </Suspense>
      {palette}
      <MachineMenu machines={machines} current={current} />
      {rulesVersion ? <span className="tag mono hidden xl:inline-flex">rules@{rulesVersion}</span> : null}
      <div className="flex shrink-0 rounded-md border bg-muted p-0.5" role="group" aria-label={t('lang')}>
        {langBtn('en')}
        {langBtn('vi')}
      </div>
      <button
        type="button"
        id="acc-redact"
        className="btn btn-g px-2"
        aria-pressed={prefs.redact}
        aria-label={redactLabel}
        title={redactLabel}
        onClick={() => setPrefs({ redact: !prefs.redact })}
      >
        <Icon n={prefs.redact ? 'eyeoff' : 'eye'} />
      </button>
      <div className="flex shrink-0 rounded-md border bg-muted p-0.5" role="group" aria-label={t('theme')}>
        {themeBtn('light', 'sun')}
        {themeBtn('dark', 'moon')}
        {themeBtn('system', 'monitor')}
      </div>
    </>
  );
}

function MachineMenu({ machines, current }: { machines: ShellMachine[]; current?: ShellMachine }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('#acc-mach')) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('click', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <details className="relative" id="acc-mach" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="btn mono list-none" aria-label={t('machine')}>
        <Icon n="laptop" className="size-3.5" />
        <R kind="machine">{current?.id ?? '—'}</R>
        <Icon n="chevd" className="size-3.5" />
      </summary>
      <div className="absolute top-9 right-0 z-40 w-64 rounded-lg border bg-popover p-1 text-[13px] text-popover-foreground shadow-md">
        {machines.map((m) => (
          <Link key={m.id} href="/machines" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent">
            <Icon n="laptop" />
            <span className="mono flex-1">
              <R kind="machine">{m.id}</R>
            </span>
            {m.current ? <span className="tag">{t('this_machine')}</span> : <span className="text-xs text-muted-foreground">{m.platform}</span>}
          </Link>
        ))}
        <p className="border-t px-2 py-1.5 text-xs text-muted-foreground">{t('machine_note')}</p>
      </div>
    </details>
  );
}

/* shell.js KEYS + design-system §10 chords. */
const KEYS: [string, string][] = [
  ['⌘K / Ctrl K', 'Command palette'],
  ['/', 'Focus search'],
  ['g o', 'Go to Overview'],
  ['g l', 'Go to Library'],
  ['g t', 'Go to Targets'],
  ['g w', 'Go to Workspaces'],
  ['g m', 'Go to MCP & Hooks'],
  ['g a', 'Go to Activity'],
  ['j / k', 'Move in lists'],
  ['Esc', 'Close overlay'],
  ['?', 'This list'],
];
const CHORDS: Record<string, string> = { o: '/', l: '/library', t: '/targets', w: '/workspaces', m: '/mcp', a: '/activity' };

function Shortcuts() {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName ?? '';
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(tag) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '?') {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === '/') {
        const input = document.querySelector<HTMLInputElement>('#main input[type=search], #main input[data-search]');
        if (input) {
          e.preventDefault();
          input.focus();
        }
      } else if (e.key === 'g') {
        g = Date.now();
      } else if (g && Date.now() - g < 1000 && CHORDS[e.key]) {
        g = 0;
        router.push(CHORDS[e.key] as string);
      } else {
        g = 0;
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [router]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="w-[min(26rem,92vw)] max-w-none gap-0 overflow-hidden rounded-xl border bg-popover p-0 text-popover-foreground shadow-lg ring-0 sm:max-w-none"
      >
        <div className="border-b px-5 py-3">
          <DialogTitle className="text-[15px] font-semibold">Keyboard shortcuts</DialogTitle>
        </div>
        <dl className="grid grid-cols-[8rem_1fr] gap-y-2 px-5 py-4 text-[13px]">
          {KEYS.map(([k, v]) => (
            <span key={k} className="contents">
              <dt>
                <span className="kbd">{k}</span>
              </dt>
              <dd className="text-muted-foreground">{v}</dd>
            </span>
          ))}
        </dl>
        <div className="flex justify-end border-t bg-muted/40 px-5 py-3">
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            {t('cancel')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
