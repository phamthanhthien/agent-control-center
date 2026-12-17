import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { CodeCopy } from './CodeCopy';
import { Icon } from './Icon';

/** Shown when a page's data could not be read: the server is not running, or it answered with an error. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const down = error instanceof ApiError && (error.code === 'not-running' || error.code === 'unreachable');
  return (
    <Card size="flat" render={<section role="alert" />} className="px-6 py-10 text-center">
      <span className="mx-auto grid size-10 place-items-center rounded-full bg-muted text-error">
        <Icon n="alert" />
      </span>
      <h2 className="mt-3 text-[15px] font-semibold">{down ? t('d.err.down') : t('d.err.title')}</h2>
      <p className="mx-auto mt-1 max-w-lg text-[13px] text-muted-foreground">
        {down ? t('d.err.down_h') : error instanceof Error ? error.message : t('d.err.title')}
      </p>
      {down ? <CodeCopy cmd="acc server start" className="mx-auto mt-4 max-w-md py-2 text-left" /> : null}
      {onRetry ? (
        <Button type="button" variant="secondary" className="mt-4" onClick={onRetry}>
          <Icon n="refresh" />
          {t('d.err.retry')}
        </Button>
      ) : null}
    </Card>
  );
}
