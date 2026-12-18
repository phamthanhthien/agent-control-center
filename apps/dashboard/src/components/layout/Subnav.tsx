import { AppLink as Link } from '@/components/common/AppLink';
import { usePathname } from '@/hooks/useAppRouter';
import { Suspense, useCallback, useState } from 'react';
import { Button } from '@/components/ui/button';
import { NavTooltipContent, Tooltip, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { PageTransition } from './PageTransition';
import { Icon } from '@/components/common/Icon';
import { MorphIcon } from '@/components/common/MorphIcon';
import { NavPill } from '@/components/common/SectionMotion';
import { useT } from '@/hooks/useT';
import { SUBNAV_COOKIE } from './subnav-cookie';
import { SUB_TABS, type SubGroup, type SubItem } from './nav';
import type { V4Key } from '@/lib/i18n/v4';

/**
 * Secondary navigation of Library and Settings (v4 `subnav`): the column it had before the sidebar rebuild, plus a
 * toggle. It stays pinned under the header while the page scrolls and collapses to an icon rail. `counts` is keyed by
 * item slug.
 */
export type SubnavProps = {
  title: V4Key;
  base: '/library' | '/settings' | '/docs';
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
    <div className="-m-6 flex min-h-[calc(100svh-3.25rem)]">
      <Suspense fallback={<SubnavRail {...props} rest="" />}>
        <SubnavRoute {...props} />
      </Suspense>
      <ContentFrame className={props.contentClassName ?? 'min-w-0 flex-1 px-9 py-6'}>{props.children}</ContentFrame>
    </div>
  );
}

/**
 * The shell keeps the navigation mounted inside a section (see `sectionOf`), so only this column runs the page
 * transition when the path changes.
 */
function ContentFrame({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className={className}>{children}</div>}>
      <ContentRoute className={className}>{children}</ContentRoute>
    </Suspense>
  );
}

function ContentRoute({ className, children }: { className: string; children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <PageTransition effect="fade" pageKey={pathname} className={className}>
      {children}
    </PageTransition>
  );
}

function SubnavRoute(props: SubnavProps) {
  const pathname = usePathname();
  return <SubnavRail {...props} rest={pathname.startsWith(`${props.base}/`) ? pathname.slice(props.base.length + 1) : ''} />;
}

/** A page that is a tab of an item (Hooks of MCP, a spec of Spec Kit, About of System) keeps that item lit. */
export function isSubItemActive(rest: string, slug: string, tabs: typeof SUB_TABS = SUB_TABS): boolean {
  // The index item of the docs has an empty slug and is lit only on its own path.
  if (slug === '') return rest === '';
  const own = rest === slug || rest.startsWith(`${slug}/`);
  if (own) return true;
  return Object.entries(tabs).some(([prefix, tab]) => tab.parent === slug && (rest === prefix || rest.startsWith(`${prefix}/`)));
}

// Open and closed share one duration and curve; only width (and opacity of the text) animates.
const MOTION = 'duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none';
// Same rules as `.subi` in globals.css, written as utilities so the row layout lives next to the markup. The active
// background is a `NavPill` that slides between items.
const ITEM =
  'relative isolate flex h-8 items-center gap-2 rounded-md px-2.5 text-[13px] text-foreground/80 not-aria-[current=page]:hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:font-medium aria-[current=page]:text-accent-foreground';
// Collapsed, a row is only as wide as the rail, so its tooltip opens next to the icon like the sidebar's.
const ROW_WIDTH = cn('transition-[width] group-data-[open=false]/subnav:w-9', MOTION);
const FADE = cn('transition-opacity group-data-[open=false]/subnav:opacity-0', MOTION);

function SubnavRail({ title, base, groups, counts = {}, rest, defaultOpen = true }: Omit<SubnavProps, 'children'> & { rest: string }) {
  const t = useT();
  const [open, setOpen] = useState(defaultOpen);
  const toggle = useCallback(() => {
    setOpen((value) => {
      document.cookie = `${SUBNAV_COOKIE}=${!value}; path=/; max-age=${60 * 60 * 24 * 7}`;
      return !value;
    });
  }, []);
  // SUB_TABS maps Library and Settings sub-pages (e.g. `hooks`) to a parent item; docs slugs are unrelated to them.
  const active = (slug: string) => isSubItemActive(rest, slug, base === '/docs' ? {} : SUB_TABS);
  const label = (item: SubItem) => item.label ?? t(item.key);
  return (
    // The outer box animates its width and clips; the inner nav keeps the full width, so labels never re-wrap mid-way.
    <div
      data-slot="subnav"
      data-open={open}
      className={cn(
        'group/subnav sticky top-0 h-[calc(100svh-3.25rem)] shrink-0 self-start overflow-hidden border-r transition-[width]',
        open ? 'w-56' : 'w-15',
        MOTION
      )}
    >
      <nav className="h-full w-56 overflow-x-hidden overflow-y-auto px-3 py-6" aria-label={t(title)}>
        <h2 className={cn('px-2.5 pb-4 text-[17px] font-semibold whitespace-nowrap', FADE)}>{t(title)}</h2>
        {groups.map((group) => (
          <div key={group.key ?? 'top'} className="pb-4">
            {group.key ? <p className={cn('lbl px-2.5 pb-1.5 whitespace-nowrap', FADE)}>{t(group.key)}</p> : null}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const count = counts[item.slug];
                return (
                  <Tooltip key={item.slug}>
                    <TooltipTrigger
                      render={
                        <Link className={cn(ITEM, ROW_WIDTH)} href={item.href} aria-label={label(item)} aria-current={active(item.slug) ? 'page' : undefined} />
                      }
                    >
                      {active(item.slug) ? <NavPill layoutId={`subnav-pill:${title}`} /> : null}
                      <Icon n={item.icon} className="shrink-0 opacity-70" />
                      <span className={cn('min-w-0 flex-1 truncate', FADE)}>{label(item)}</span>
                      {count != null ? <span className={cn('text-xs text-muted-foreground', FADE)}>{count}</span> : null}
                    </TooltipTrigger>
                    <NavTooltipContent hidden={open}>{count != null ? `${label(item)} · ${count}` : label(item)}</NavTooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-nav-trigger="sub"
        className="absolute top-5.5 right-4"
        aria-label={t('sub_toggle')}
        aria-expanded={open}
        onClick={toggle}
      >
        <MorphIcon n={open ? 'panelclose' : 'panelopen'} />
      </Button>
    </div>
  );
}
