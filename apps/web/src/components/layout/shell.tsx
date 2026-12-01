'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Tag } from '@acc/ui/components/tag';
import { StatusBadge } from '@/components/common/status-badge';
import { Button } from '@acc/ui/components/button';
import { Dialog, DialogContent, DialogTitle } from '@acc/ui/components/dialog';
import { TooltipProvider } from '@acc/ui/components/tooltip';
import { PageTransition } from './page-transition';
import { Icon } from '@/components/common/icon';
import { useT } from '@/lib/i18n/use-i18n';
import { NAV, routeMeta } from './nav';
import { R, RedactNamesProvider } from '@/components/common/redact';
import { StagingProvider } from '@/components/common/staging';
import { ApprovalBadge } from './agent-approvals';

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

/** v4 compact shell: 5-item sidebar, slim top bar (crumbs, ⌘K, status chip), main area. docs/design/mockups/v4/shell.js. */
export function Shell({
  children,
  palette,
  driftCount,
  machines,
  rulesVersion,
  workspaceIds = [],
  machineNames,
  acp = false,
}: {
  children: React.ReactNode;
  palette: React.ReactNode;
  driftCount: number;
  machines: ShellMachine[];
  rulesVersion: string | null;
  workspaceIds?: string[];
  machineNames?: string[];
  /** `experimental.acp` is on: the sidebar shows the Agents item and its approval badge. */
  acp?: boolean;
}) {
  const t = useT();
  const machineIds = useMemo(() => machineNames ?? machines.map((m) => m.id), [machineNames, machines]);
  const current = machines.find((m) => m.current) ?? machines[0];
  return (
    <RedactNamesProvider workspaces={workspaceIds} machines={machineIds}>
      <TooltipProvider delay={150} closeDelay={100}>
        <StagingProvider>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-md focus:bg-primary focus:px-3 focus:py-1.5 focus:text-primary-foreground"
          >
            {t('skip')}
          </a>
          <div className="flex h-screen overflow-hidden">
            <aside id="nav" className="flex w-56 shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar" aria-label={t('nav_primary')}>
              <Sidebar driftCount={driftCount} acp={acp} />
            </aside>
            <div className="flex min-w-0 flex-1 flex-col">
              <header id="top" className="flex h-13 shrink-0 items-center gap-4 border-b px-6">
                <Suspense fallback={<nav aria-label="Breadcrumb" className="min-w-0 shrink-0" />}>
                  <Crumbs />
                </Suspense>
                {palette}
                <Link
                  href="/settings/health"
                  id="acc-status"
                  title={t('status_chip')}
                  className="flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-xs text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="size-2 rounded-full bg-synced" aria-hidden />
                  <span className="mono">
                    <R kind="machine">{current?.id ?? '—'}</R>
                  </span>
                  {rulesVersion ? (
                    <>
                      <span className="opacity-50" aria-hidden>
                        ·
                      </span>
                      <span className="mono">rules@{rulesVersion}</span>
                    </>
                  ) : null}
                </Link>
              </header>
              {/* relative: contain absolute .sr-only children so they cannot stretch document height and let the window scroll the whole shell */}
              <main id="main" className="relative min-h-0 flex-1 overflow-auto p-6">
                <Suspense fallback={<>{children}</>}>
                  <Frame>{children}</Frame>
                </Suspense>
              </main>
            </div>
          </div>
          <Shortcuts />
        </StagingProvider>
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

function Sidebar({ driftCount, acp }: { driftCount: number; acp: boolean }) {
  return (
    <Suspense fallback={<SidebarBody driftCount={driftCount} parent="" acp={acp} />}>
      <SidebarRoute driftCount={driftCount} acp={acp} />
    </Suspense>
  );
}

function SidebarRoute({ driftCount, acp }: { driftCount: number; acp: boolean }) {
  return <SidebarBody driftCount={driftCount} parent={routeMeta(usePathname()).parent} acp={acp} />;
}

function SidebarBody({ driftCount, parent, acp }: { driftCount: number; parent: string; acp: boolean }) {
  const t = useT();
  return (
    <>
      <div className="flex h-13 shrink-0 items-center gap-2 px-4">
        <span className="grid size-7 place-items-center rounded-md bg-primary text-[13px] font-semibold text-primary-foreground">A</span>
        <b className="text-sm">Agent Control Center</b>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pt-2" aria-label={t('nav_primary')}>
        {NAV.map((item) => (
          <Link key={item.id} className="navi h-9" href={item.href} aria-current={item.id === parent ? 'page' : undefined}>
            <Icon n={item.icon} />
            <span className="flex-1">{t(item.key)}</span>
            {item.id === 'workspaces' && driftCount > 0 ? (
              <StatusBadge kind="drift" className="px-1.5">
                {driftCount}
              </StatusBadge>
            ) : null}
          </Link>
        ))}
        {acp ? (
          <Link className="navi h-9" href="/console" aria-current={parent === 'agents' ? 'page' : undefined}>
            <Icon n="bot" />
            <span className="flex-1">{t('nav_agents')}</span>
            <ApprovalBadge />
          </Link>
        ) : null}
        {process.env.NODE_ENV === 'development' ? (
          <Link className="navi h-9 opacity-70" href="/states">
            <Icon n="info" />
            <span className="flex-1">{t('nav_states')}</span>
            <Tag>dev</Tag>
          </Link>
        ) : null}
      </nav>
      <div className="shrink-0 border-t border-sidebar-border p-3 text-xs text-muted-foreground">
        <Link href="/settings/system" className="flex items-center gap-2 rounded-md px-1 py-1 hover:text-foreground">
          <span className="size-2 rounded-full bg-synced" aria-hidden />
          <span>
            {t('side_local')} · <span className="mono">127.0.0.1:3456</span>
          </span>
        </Link>
      </div>
    </>
  );
}

function Crumbs() {
  const t = useT();
  const pathname = usePathname();
  const meta = routeMeta(pathname);
  const sep = <span className="opacity-50">/</span>;
  return (
    <nav id="acc-crumbs" aria-label="Breadcrumb" className="flex min-w-0 shrink-0 items-center gap-2 text-[13px] text-muted-foreground">
      {meta.trail.map(([k, href]) => (
        <span key={k} className="contents">
          <Link href={href} className="whitespace-nowrap hover:text-foreground">
            {t(k)}
          </Link>
          {sep}
        </span>
      ))}
      <span className="truncate text-foreground" aria-current="page">
        {meta.titleIsKey ? t(meta.title) : meta.redactTitle ? <R kind="repo">{meta.title}</R> : meta.title}
      </span>
    </nav>
  );
}

const KEYS: [string, string][] = [
  ['⌘K / Ctrl K', 'Command palette'],
  ['/', 'Focus search'],
  ['g o', 'Go to Overview'],
  ['g s', 'Go to Sessions'],
  ['g w', 'Go to Workspaces'],
  ['g l', 'Go to Library'],
  ['g h', 'Go to Settings › Health'],
  ['j / k', 'Move in lists'],
  ['Esc', 'Close overlay'],
  ['?', 'This list'],
];
const CHORDS: Record<string, string> = { o: '/', s: '/sessions', w: '/workspaces', l: '/library/rules', h: '/settings/health' };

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
          <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
            {t('cancel')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
