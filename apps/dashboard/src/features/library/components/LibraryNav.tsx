import { useRouterState } from '@tanstack/react-router';
import { AppLink } from '@/components/common/AppLink';
import { Icon } from '@/components/common/Icon';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import { LIBRARY_NAV, libraryIdOf, type LibraryNavItem } from '../lib/library-nav';

const ITEM = 'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

/** The sub-navigation of Library. Sections not migrated yet open the placeholder page. */
export function LibraryNav() {
  const { t } = useI18n();
  const active = libraryIdOf(useRouterState({ select: (state) => state.location.pathname }));
  const item = (nav: LibraryNavItem) => {
    const className = cn(
      ITEM,
      nav.id === active ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
    );
    const content = (
      <>
        <Icon n={nav.icon} />
        {t(nav.key)}
      </>
    );
    return (
      <li key={nav.id}>
        <AppLink href={nav.href} className={className} aria-current={nav.id === active ? 'page' : undefined}>
          {content}
        </AppLink>
      </li>
    );
  };
  return (
    <nav aria-label={t('t.nav_library')} className="w-44 shrink-0">
      <p className="lbl px-2.5 pb-1">{t('t.nav_library')}</p>
      <ul className="space-y-0.5">{LIBRARY_NAV.filter((nav) => nav.migrated).map(item)}</ul>
      <p className="lbl px-2.5 pt-4 pb-1">{t('d.lib.nav.more')}</p>
      <ul className="space-y-0.5">{LIBRARY_NAV.filter((nav) => !nav.migrated).map(item)}</ul>
    </nav>
  );
}
