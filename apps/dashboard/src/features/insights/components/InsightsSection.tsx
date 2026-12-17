import type { ReactNode } from 'react';
import { Icon } from '@/components/common/Icon';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';

/** A titled table of the page with its CSV button. The CSV is built in the browser from the data on screen. */
export function InsightsSection({
  id,
  title,
  hint,
  onCsv,
  children,
}: {
  id: string;
  title: string;
  hint?: ReactNode;
  onCsv?: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Card size="flat" render={<section aria-labelledby={`ins-${id}`} />}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <h2 id={`ins-${id}`} className="text-[15px] font-semibold">
          {title}
        </h2>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
        {onCsv ? (
          <Button variant="secondary" size="compact" type="button" className="ml-auto" aria-label={t('i.csv.label', { t: title })} onClick={onCsv}>
            <Icon n="download" />
            {t('i.csv')}
          </Button>
        ) : null}
      </div>
      <div className="border-t">{children}</div>
    </Card>
  );
}

export function SectionEmpty() {
  const { t } = useI18n();
  return <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('i.none')}</p>;
}
