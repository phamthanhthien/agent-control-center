import { Link, useRouterState } from '@tanstack/react-router';
import { Icon } from '@/components/common/Icon';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';

/** Shown for every URL that matches no route. */
export function NotFoundPage() {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return (
    <SectionMotion data-page="not-found" className="mx-auto max-w-2xl">
      <Card size="flat" render={<section aria-labelledby="h-404" />} className="px-6 py-12 text-center">
        <span className="mx-auto grid size-10 place-items-center rounded-full bg-primary/15 text-primary">
          <Icon n="help" />
        </span>
        <h1 id="h-404" className="mt-3 text-xl font-semibold">
          {t('d.nf.title')}
        </h1>
        <p className="mx-auto mt-1 max-w-md text-[13px] text-muted-foreground">{t('d.nf.text')}</p>
        <p className="mono mt-3 text-xs break-all text-muted-foreground">{pathname}</p>
        <div className="mt-5 flex justify-center">
          <Button render={<Link to="/" />} nativeButton={false}>
            {t('t.nav_overview')}
          </Button>
        </div>
      </Card>
    </SectionMotion>
  );
}
