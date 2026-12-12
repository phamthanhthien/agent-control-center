import type { ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { useTheme } from 'next-themes';
import { AppLink } from '@/components/common/AppLink';
import { Icon } from '@/components/common/Icon';
import { R, RedactNamesProvider } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { LanguageToggler } from '@/components/ui/language-toggler';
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
import { useAcpApprovals } from '@/hooks/useAcpApprovals';
import { useI18n } from '@/hooks/useI18n';
import { LOCALES } from '@/hooks/usePrefs';
import { cn } from '@/lib/utils';
import { useShellQuery } from '@/services/queries/shell/useShellQuery';
import { NAV, navIdOf, navItems } from './nav';

const EMPTY: string[] = [];

/** The compact shell of apps/web: collapsible sidebar, slim top bar (trigger, title, machine chip), scrolling main. */
export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const shell = useShellQuery().data;
  const current = shell?.machines.find((m) => m.current) ?? shell?.machines[0];
  const active = navIdOf(pathname);
  const title = NAV.find((item) => item.id === active);
  return (
    <RedactNamesProvider workspaces={shell?.workspaceIds ?? EMPTY} machines={shell?.machineNames ?? EMPTY}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-md focus:bg-primary focus:px-3 focus:py-1.5 focus:text-primary-foreground"
      >
        {t('t.skip')}
      </a>
      <SidebarProvider defaultOpen className="h-screen min-h-0 overflow-hidden">
        <AppSidebar active={active} driftCount={shell?.driftCount ?? 0} acp={shell?.acp ?? false} />
        <SidebarInset className="h-screen min-w-0 flex-1 overflow-hidden">
          <header id="top" className="flex h-[calc(3.25rem+env(safe-area-inset-top))] shrink-0 items-center gap-3 border-b px-4 pt-[env(safe-area-inset-top)]">
            <SidebarTrigger data-nav-trigger="main" className="-ml-1 shrink-0" aria-label={t('t.side_toggle')} />
            <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-muted-foreground">
              <span className="truncate text-foreground" aria-current="page">
                {title ? t(title.key) : ''}
              </span>
            </nav>
            <span
              id="acc-status"
              title={t('t.status_chip')}
              className="flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-xs text-muted-foreground"
            >
              <span className={cn('size-2 rounded-full', shell ? 'bg-synced' : 'bg-disabled')} aria-hidden />
              <span className="mono">
                <R kind="machine">{current?.id ?? '—'}</R>
              </span>
              {shell?.rulesVersion ? (
                <>
                  <span className="opacity-50" aria-hidden>
                    ·
                  </span>
                  <span className="mono">rules@{shell.rulesVersion}</span>
                </>
              ) : null}
            </span>
          </header>
          <main id="main" className="relative min-h-0 flex-1 [scrollbar-gutter:stable] overflow-auto p-6">
            {children}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </RedactNamesProvider>
  );
}

function AppSidebar({ active, driftCount, acp }: { active: string; driftCount: number; acp: boolean }) {
  const { t, locale, setLocale } = useI18n();
  // Pending approval cards over every ACP session, pushed by the tab's ACP stream.
  const waiting = useAcpApprovals(acp)?.count ?? 0;
  const { theme, resolvedTheme, setTheme } = useTheme();
  const local = `${t('t.side_local')} · ${window.location.host}`;
  return (
    <Sidebar id="nav" collapsible="icon" mobileTitle="Agent Control Center">
      <SidebarHeader className="h-13 shrink-0 justify-center">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton render={<Link to="/" />} tooltip="Agent Control Center" aria-label="Agent Control Center">
              <span className="grid size-5 shrink-0 place-items-center rounded-md bg-primary text-[12px] font-semibold text-primary-foreground">A</span>
              <span className="font-semibold">Agent Control Center</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <nav aria-label={t('t.nav_primary')}>
              <SidebarMenu>
                {navItems(acp).map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      render={<AppLink href={item.href} />}
                      isActive={item.id === active}
                      tooltip={t(item.key)}
                      aria-current={item.id === active ? 'page' : undefined}
                    >
                      <Icon n={item.icon} />
                      <span>{t(item.key)}</span>
                    </SidebarMenuButton>
                    {item.id === 'workspaces' && driftCount > 0 ? (
                      <SidebarMenuBadge>
                        <StatusBadge kind="drift" className="px-1.5">
                          {driftCount}
                        </StatusBadge>
                      </SidebarMenuBadge>
                    ) : null}
                    {item.id === 'agents' && waiting > 0 ? (
                      <SidebarMenuBadge data-acp-badge>
                        <StatusBadge kind="drift" className="px-1.5" title={t('v.acp_card_needed')}>
                          {waiting}
                        </StatusBadge>
                      </SidebarMenuBadge>
                    ) : null}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem className="flex gap-1 group-data-[collapsible=icon]:flex-col">
            <ThemeToggler
              theme={(theme as ThemeSelection | undefined) ?? 'system'}
              resolvedTheme={resolvedTheme === 'dark' ? 'dark' : 'light'}
              setTheme={setTheme}
              labels={{ theme: t('t.theme_label'), light: t('t.theme_light'), dark: t('t.theme_dark'), system: t('t.theme_system') }}
              showLabel
              className={cn(sidebarMenuButtonVariants(), 'min-w-0 flex-1 text-[13px]')}
              buttonProps={{ 'data-sidebar': 'menu-button' } as React.ComponentProps<'button'>}
            />
            <LanguageToggler
              locale={locale}
              locales={LOCALES}
              onChange={setLocale}
              labels={{ language: t('t.lang_label'), en: 'English', vi: 'Tiếng Việt' }}
              showLabel
              className={cn(sidebarMenuButtonVariants(), 'min-w-0 flex-1 text-[13px]')}
              buttonProps={{ 'data-sidebar': 'menu-button' } as React.ComponentProps<'button'>}
            />
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip={local} className="text-xs text-muted-foreground" aria-label={local}>
              <span className="grid size-4 shrink-0 place-items-center" aria-hidden>
                <span className="size-2 rounded-full bg-synced" />
              </span>
              <span>
                {t('t.side_local')} · <span className="mono">{window.location.host}</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
