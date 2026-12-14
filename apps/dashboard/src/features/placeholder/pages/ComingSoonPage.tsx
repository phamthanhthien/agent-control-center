import { Link, useRouterState } from '@tanstack/react-router';
import { NAV, navIdOf } from '@/app/nav';
import { Icon } from '@/components/common/Icon';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LEGACY_WEB_URL } from '@/configs/app-config';
import { useI18n } from '@/hooks/useI18n';

/** A page that is not migrated yet: says so and links to the same path in the legacy dashboard, so nothing 404s. */
export function ComingSoonPage() {
  const { t } = useI18n();
  const location = useRouterState({ select: (state) => state.location });
  const item = NAV.find((nav) => nav.id === navIdOf(location.pathname));
  const legacy = `${LEGACY_WEB_URL}${location.pathname}${location.searchStr}`;
  // `acc dashboard` serves this app on the legacy port: a link to the same origin would open this very page.
  const legacyIsHere = new URL(LEGACY_WEB_URL, window.location.origin).origin === window.location.origin;
  return (
    <SectionMotion data-page="coming-soon" className="mx-auto max-w-2xl">
      <Card size="flat" render={<section aria-labelledby="h-soon" />} className="px-6 py-12 text-center">
        <span className="mx-auto grid size-10 place-items-center rounded-full bg-primary/15 text-primary">
          <Icon n={item?.icon ?? 'rocket'} />
        </span>
        <h1 id="h-soon" className="mt-3 text-xl font-semibold">
          {item ? t(item.key) : location.pathname}
        </h1>
        <p className="mx-auto mt-1 max-w-md text-[13px] text-muted-foreground">{t(legacyIsHere ? 'd.soon.text_here' : 'd.soon.text')}</p>
        <div className="mt-5 flex justify-center gap-2">
          {legacyIsHere ? null : (
            <Button render={<a href={legacy} />} nativeButton={false}>
              <Icon n="ext" />
              {t('d.soon.open')}
            </Button>
          )}
          <Button variant="secondary" render={<Link to="/" />} nativeButton={false}>
            {t('t.nav_overview')}
          </Button>
        </div>
        {legacyIsHere ? null : <p className="mono mt-4 text-xs text-muted-foreground">{legacy}</p>}
      </Card>
    </SectionMotion>
  );
}
