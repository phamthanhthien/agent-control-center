import { AppLink as Link } from '@/components/common/AppLink';
import { usePathname, useAppRouter as useRouter } from '@/hooks/useAppRouter';
import { Suspense, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Tag } from '@/components/ui/tag';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useTheme } from 'next-themes';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  sidebarMenuButtonVariants,
} from '@/components/ui/sidebar';
import { ThemeToggler, type ThemeSelection } from '@/components/ui/theme-toggler';
import { LanguageToggler } from '@/components/ui/language-toggler';
import { TooltipProvider } from '@/components/ui/tooltip';
import { PageTransition } from './PageTransition';
import { Icon } from '@/components/common/Icon';
import { useT } from '@/hooks/useT';
import { LOCALES } from '@/lib/i18n/locale';
import { useLocale, useSwitchLocale } from '@/hooks/usePrefs';
import { NAV, routeMeta } from './nav';
import { R, RedactNamesProvider } from '@/components/common/Redact';
import { StagingProvider } from '@/components/common/Staging';
import { ApprovalBadge } from './AgentApprovals';
import { EnabledAgentsProvider } from './EnabledAgents';
import { UsageWidget } from './UsageWidget';
import type { SidebarUsage } from '@/services/api/types';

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

/** v4 compact shell: collapsible animate-ui sidebar, slim top bar (trigger, crumbs, ⌘K, status chip), main area. See design-system.md §4. */
export function Shell({
  children,
  palette,
  driftCount,
  machines,
  rulesVersion,
  workspaceIds = [],
  machineNames,
  acp = false,
  enabledTargets,
  sidebarOpen = true,
  usage,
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
  /** The adapters switched on in acc.config.yaml. Undefined (the loading fallback): every adapter counts as on. */
  enabledTargets?: string[];
  /** The `sidebar_state` cookie, read on the server so the first render is already collapsed or expanded. */
  sidebarOpen?: boolean;
  /** Today's usage per tool for the sidebar widget. Undefined (the loading fallback): no widget. */
  usage?: SidebarUsage;
}) {
  const t = useT();
  const machineIds = useMemo(() => machineNames ?? machines.map((m) => m.id), [machineNames, machines]);
  const current = machines.find((m) => m.current) ?? machines[0];
  return (
    <EnabledAgentsProvider targets={enabledTargets}>
      <RedactNamesProvider workspaces={workspaceIds} machines={machineIds}>
        <TooltipProvider delay={150} closeDelay={100}>
          <StagingProvider>
            <a
              href="#main"
              className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-md focus:bg-primary focus:px-3 focus:py-1.5 focus:text-primary-foreground"
            >
              {t('skip')}
            </a>
            <SidebarProvider defaultOpen={sidebarOpen} className="h-screen min-h-0 overflow-hidden">
              <AppSidebar driftCount={driftCount} acp={acp} usage={usage} />
              <SidebarInset className="h-screen min-w-0 flex-1 overflow-hidden">
                <header
                  id="top"
                  className="flex h-[calc(3.25rem+env(safe-area-inset-top))] shrink-0 items-center gap-3 border-b px-4 pt-[env(safe-area-inset-top)]"
                >
                  <SidebarTrigger data-nav-trigger="main" className="-ml-1 shrink-0" aria-label={t('side_toggle')} />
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
                <main id="main" className="relative min-h-0 flex-1 [scrollbar-gutter:stable] overflow-auto p-6">
                  <Suspense fallback={<>{children}</>}>
                    <Frame>{children}</Frame>
                  </Suspense>
                </main>
              </SidebarInset>
            </SidebarProvider>
            <Shortcuts />
          </StagingProvider>
        </TooltipProvider>
      </RedactNamesProvider>
    </EnabledAgentsProvider>
  );
}

/** Sections with a sub-navigation: inside one the navigation stays mounted and only its content column transitions. */
const SECTIONS = ['/docs', '/library', '/settings'];

export function sectionOf(pathname: string): string {
  return SECTIONS.find((base) => pathname === base || pathname.startsWith(`${base}/`)) ?? pathname;
}

function Frame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <PageTransition effect="fade" pageKey={sectionOf(pathname)}>
      {children}
    </PageTransition>
  );
}

function AppSidebar({ driftCount, acp, usage }: { driftCount: number; acp: boolean; usage?: SidebarUsage }) {
  return (
    <Suspense fallback={<SidebarBody driftCount={driftCount} parent="" acp={acp} usage={usage} />}>
      <SidebarRoute driftCount={driftCount} acp={acp} usage={usage} />
    </Suspense>
  );
}

function SidebarRoute({ driftCount, acp, usage }: { driftCount: number; acp: boolean; usage?: SidebarUsage }) {
  return <SidebarBody driftCount={driftCount} parent={routeMeta(usePathname()).parent} acp={acp} usage={usage} />;
}

function SidebarBody({ driftCount, parent, acp, usage }: { driftCount: number; parent: string; acp: boolean; usage?: SidebarUsage }) {
  const t = useT();
  const { theme, resolvedTheme, setTheme } = useTheme();
  const locale = useLocale();
  const switchLocale = useSwitchLocale();
  // The address this dashboard is served from (apps/web runs on 127.0.0.1:3456 and writes that).
  const local = `${t('side_local')} · ${window.location.host}`;
  return (
    <Sidebar id="nav" collapsible="icon" mobileTitle="Agent Control Center">
      <SidebarHeader className="h-13 shrink-0 justify-center">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton render={<Link href="/" />} tooltip="Agent Control Center" aria-label="Agent Control Center">
              <span className="grid size-5 shrink-0 place-items-center rounded-md bg-primary text-[12px] font-semibold text-primary-foreground">A</span>
              <span className="font-semibold">Agent Control Center</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <nav aria-label={t('nav_primary')}>
              <SidebarMenu>
                {NAV.map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      render={<Link href={item.href} />}
                      isActive={item.id === parent}
                      tooltip={t(item.key)}
                      aria-current={item.id === parent ? 'page' : undefined}
                    >
                      <Icon n={item.icon} />
                      <span>{t(item.key)}</span>
                    </SidebarMenuButton>
                    {item.id === 'workspaces' && driftCount > 0 ? (
                      <>
                        <SidebarMenuBadge>
                          <StatusBadge kind="drift" className="px-1.5">
                            {driftCount}
                          </StatusBadge>
                        </SidebarMenuBadge>
                        <CollapsedDot label={String(driftCount)} />
                      </>
                    ) : null}
                    {/* The Agents chat is the Live chat tab of Sessions, so its pending approvals count shows here. */}
                    {item.id === 'sessions' && acp ? (
                      <SidebarMenuBadge>
                        <ApprovalBadge />
                      </SidebarMenuBadge>
                    ) : null}
                  </SidebarMenuItem>
                ))}
                {import.meta.env.DEV ? (
                  <SidebarMenuItem>
                    <SidebarMenuButton render={<Link href="/states" />} tooltip={t('nav_states')} className="opacity-70">
                      <Icon n="info" />
                      <span>{t('nav_states')}</span>
                    </SidebarMenuButton>
                    <SidebarMenuBadge>
                      <Tag>dev</Tag>
                    </SidebarMenuBadge>
                  </SidebarMenuItem>
                ) : null}
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border">
        <UsageWidget usage={usage} />
        <SidebarMenu>
          <SidebarMenuItem className="flex gap-1 group-data-[collapsible=icon]:flex-col">
            <ThemeToggler
              theme={(theme as ThemeSelection | undefined) ?? 'system'}
              resolvedTheme={resolvedTheme === 'dark' ? 'dark' : 'light'}
              setTheme={setTheme}
              labels={{ theme: t('theme_label'), light: t('theme_light'), dark: t('theme_dark'), system: t('theme_system') }}
              showLabel
              className={cn(sidebarMenuButtonVariants(), 'min-w-0 flex-1 text-[13px]')}
              buttonProps={{ 'data-sidebar': 'menu-button' } as React.ComponentProps<'button'>}
            />
            <LanguageToggler
              locale={locale}
              locales={LOCALES}
              onChange={switchLocale}
              labels={{ language: t('lang_label'), en: 'English', vi: 'Tiếng Việt' }}
              showLabel
              className={cn(sidebarMenuButtonVariants(), 'min-w-0 flex-1 text-[13px]')}
              buttonProps={{ 'data-sidebar': 'menu-button' } as React.ComponentProps<'button'>}
            />
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link href="/docs" />}
              isActive={parent === 'docs'}
              tooltip={t('nav_docs')}
              aria-current={parent === 'docs' ? 'page' : undefined}
              className="text-[13px]"
            >
              <Icon n="help" />
              <span>{t('nav_docs')}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton render={<Link href="/settings/system" />} tooltip={local} className="text-xs text-muted-foreground" aria-label={local}>
              <span className="grid size-4 shrink-0 place-items-center" aria-hidden>
                <span className="size-2 rounded-full bg-synced" />
              </span>
              <span>
                {t('side_local')} · <span className="mono">{window.location.host}</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/** A small dot on the icon while the sidebar is collapsed to icons (the count badge is hidden then). */
function CollapsedDot({ label }: { label: string }) {
  return (
    <span
      aria-hidden
      data-slot="collapsed-dot"
      className="pointer-events-none absolute top-1 right-1 hidden size-2 rounded-full bg-drift ring-2 ring-sidebar group-data-[collapsible=icon]:block"
      title={label}
    />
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
