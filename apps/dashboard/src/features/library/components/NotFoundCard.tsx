import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { SectionMotion } from '@/components/common/SectionMotion';

/** A rule or skill that does not exist (or no longer does): says so and links back to the list. */
export function NotFoundCard({ what, id, back }: { what: string; id: string; back: '/library/rules' | '/library/skills' }) {
  const { t } = useI18n();
  return (
    <SectionMotion>
      <Card size="flat" render={<section role="status" />} className="mx-auto max-w-xl px-6 py-10 text-center">
        <h1 className="text-[15px] font-semibold">{what}</h1>
        <p className="mono mt-1 text-xs text-muted-foreground">{id}</p>
        <Button variant="secondary" className="mt-4" render={<Link to={back} />} nativeButton={false}>
          {t('d.lib.back_list')}
        </Button>
      </Card>
    </SectionMotion>
  );
}
