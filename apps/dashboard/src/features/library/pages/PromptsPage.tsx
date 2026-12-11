import { PageHeader } from '@/components/common/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { usePromptsQuery } from '@/services/queries/library/usePromptsQuery';
import { LibraryGate } from '../components/LibraryGate';
import { TextBlock } from '../components/TextBlock';

/** Library > Prompts: the prompt files of the registry, with their placeholders and text. */
export function PromptsPage() {
  const { t } = useI18n();
  const query = usePromptsQuery();
  return (
    <div data-page="library-prompts" className="space-y-4">
      <PageHeader size="md" title={t('d.lib.prompts.title')} sub={t('d.lib.prompts.sub')} />
      <LibraryGate query={query}>
        {query.data && query.data.prompts.length === 0 ? (
          <p className="rounded-lg border px-4 py-8 text-center text-[13px] text-muted-foreground">{t('d.lib.prompts.none')}</p>
        ) : null}
        {query.data && query.data.prompts.length > 0 ? (
          <Card size="flat" render={<section aria-label={t('d.lib.prompts.title')} />} className="overflow-hidden">
            <ul className="divide-y">
              {query.data.prompts.map((prompt) => (
                <li key={prompt.id} className="space-y-1.5 px-4 py-3 text-[13px]">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{prompt.title}</span>
                    <span className="mono text-xs text-muted-foreground">{prompt.id}</span>
                    {prompt.args.map((arg) => (
                      <Badge key={arg} variant="tag">{`{{${arg}}}`}</Badge>
                    ))}
                  </p>
                  {prompt.description ? <p className="text-muted-foreground">{prompt.description}</p> : null}
                  <p className="mono text-xs text-muted-foreground">{prompt.path}</p>
                  <TextBlock summary={t('d.lib.show_text')} text={prompt.body} />
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </LibraryGate>
    </div>
  );
}
