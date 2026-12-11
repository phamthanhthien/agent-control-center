import { Icon } from '@/components/common/Icon';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { useExportMemoryMutation } from '@/services/mutations/memory/useExportMemoryMutation';

/** Two buttons that download the memories of a repo (or all of them) as JSON or Markdown. Forgotten ones are never in the file. */
export function MemoryExport({ repo }: { repo?: string }) {
  const { t } = useI18n();
  const exporter = useExportMemoryMutation();
  const run = (format: 'json' | 'md') => exporter.mutate({ format, repo });
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        disabled={exporter.isPending}
        onClick={() => run('json')}
        title={repo ? t('d.mem.export_repo', { repo }) : t('d.mem.export_all')}
      >
        <Icon n="download" />
        {t('d.mem.export_json')}
      </Button>
      <Button
        type="button"
        variant="secondary"
        disabled={exporter.isPending}
        onClick={() => run('md')}
        title={repo ? t('d.mem.export_repo', { repo }) : t('d.mem.export_all')}
      >
        <Icon n="download" />
        {t('d.mem.export_md')}
      </Button>
      <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
        {exporter.isSuccess ? t('d.mem.export_done', { name: exporter.data }) : null}
        {exporter.isError ? <span className="text-error">{t('d.mem.export_failed')}</span> : null}
      </span>
    </div>
  );
}
