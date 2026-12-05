'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense } from 'react';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from '@acc/ui/components/sidebar';
import { Icon } from '@/components/common/icon';
import { useT } from '@/lib/i18n/use-i18n';
import { SUBNAV_COOKIE } from './subnav-cookie';
import type { SubGroup } from './nav';
import type { V4Key } from '@/lib/i18n/v4';

/** Secondary navigation of Library and Settings (v4 `subnav`): a second sidebar that stays pinned and collapses to icons. `counts` is keyed by item slug. */
export type SubnavProps = {
  title: V4Key;
  base: '/library' | '/settings';
  groups: SubGroup[];
  counts?: Record<string, string | number | null>;
  /** The page next to the navigation. */
  children: React.ReactNode;
  contentClassName?: string;
  /** From the `subnav_state` cookie, read on the server. */
  defaultOpen?: boolean;
};

export function Subnav(props: SubnavProps) {
  return (
    <Suspense fallback={<SubnavBody {...props} rest="" />}>
      <SubnavRoute {...props} />
    </Suspense>
  );
}

function SubnavRoute(props: SubnavProps) {
  const pathname = usePathname();
  return <SubnavBody {...props} rest={pathname.startsWith(`${props.base}/`) ? pathname.slice(props.base.length + 1) : ''} />;
}

/** A spec page is opened from the Preset list, so Preset stays lit while a spec is open. */
const ALIASES: Record<string, string> = { 'speckit/specs': 'speckit/preset' };

export function isSubItemActive(rest: string, slug: string): boolean {
  const own = rest === slug || rest.startsWith(`${slug}/`);
  if (own) return true;
  return Object.entries(ALIASES).some(([prefix, target]) => target === slug && (rest === prefix || rest.startsWith(`${prefix}/`)));
}

function SubnavBody({ title, groups, counts = {}, rest, children, contentClassName, defaultOpen = true }: SubnavProps & { rest: string }) {
  const t = useT();
  return (
    <SidebarProvider
      defaultOpen={defaultOpen}
      cookieName={SUBNAV_COOKIE}
      noShortcut
      width="14rem"
      widthIcon="3.25rem"
      className="-m-6 min-h-0"
      style={{ width: 'auto', minHeight: 'calc(100svh - 3.25rem)' }}
    >
      {/* Pinned while the page scrolls: sticky in <main>, with the sidebar's container absolute inside it. On a phone the
          Sidebar renders its sheet in a portal, so this box staying hidden does not matter. */}
      <div className="sticky top-0 hidden h-[calc(100svh-3.25rem)] shrink-0 self-start md:block">
        <Sidebar collapsible="icon" position="absolute" mobileTitle={t(title)} aria-label={t(title)}>
          <SubnavContent title={title} groups={groups} counts={counts} rest={rest} />
        </Sidebar>
      </div>
      <div className={contentClassName ?? 'min-w-0 flex-1 px-9 py-6'}>
        <div className="mb-4 flex items-center gap-2 md:hidden">
          <SidebarTrigger data-nav-trigger="sub" aria-label={t('sub_toggle')} />
          <b className="text-[15px]">{t(title)}</b>
        </div>
        {children}
      </div>
    </SidebarProvider>
  );
}

function SubnavContent({ title, groups, counts = {}, rest }: Pick<SubnavProps, 'title' | 'groups' | 'counts'> & { rest: string }) {
  const t = useT();
  return (
    <>
      <SidebarHeader className="h-13 shrink-0 flex-row items-center justify-between gap-1 px-3">
        <h2 className="truncate text-[15px] font-semibold group-data-[collapsible=icon]:hidden">{t(title)}</h2>
        <SidebarTrigger data-nav-trigger="sub" className="shrink-0 max-md:hidden" aria-label={t('sub_toggle')} />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t(title)}>
          {groups.map((group) => (
            <SidebarGroup key={group.key ?? 'top'} className="py-1">
              {group.key ? <SidebarGroupLabel>{t(group.key)}</SidebarGroupLabel> : null}
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => {
                    const count = counts[item.slug];
                    const active = isSubItemActive(rest, item.slug);
                    return (
                      <SidebarMenuItem key={item.slug}>
                        <SidebarMenuButton
                          render={<Link href={item.href} />}
                          isActive={active}
                          tooltip={count != null ? `${t(item.key)} · ${count}` : t(item.key)}
                          aria-current={active ? 'page' : undefined}
                        >
                          <Icon n={item.icon} className="opacity-70" />
                          <span>{t(item.key)}</span>
                        </SidebarMenuButton>
                        {count != null ? (
                          <>
                            <SidebarMenuBadge className="font-normal text-muted-foreground">{count}</SidebarMenuBadge>
                            <span
                              aria-hidden
                              data-slot="collapsed-count"
                              className="pointer-events-none absolute -top-0.5 -right-0.5 hidden h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground tabular-nums group-data-[collapsible=icon]:flex"
                            >
                              {count}
                            </span>
                          </>
                        ) : null}
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
      <SidebarRail />
    </>
  );
}
