import { PageHeader } from '@/components/common/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { useAgentsQuery } from '@/services/queries/library/useAgentsQuery';
import { LibraryGate } from '../components/LibraryGate';
import { TextBlock } from '../components/TextBlock';

/** Library > Agents: the subagents of the registry, with their tools, model and instructions. */
export function AgentsPage() {
  const { t } = useI18n();
  const query = useAgentsQuery();
  return (
    <div data-page="library-agents" className="space-y-4">
      <PageHeader size="md" title={t('d.lib.agents.title')} sub={t('d.lib.agents.sub')} />
      <LibraryGate query={query}>
        {query.data && query.data.agents.length === 0 ? (
          <p className="rounded-lg border px-4 py-8 text-center text-[13px] text-muted-foreground">{t('d.lib.agents.none')}</p>
        ) : null}
        {query.data && query.data.agents.length > 0 ? (
          <Card size="flat" render={<section aria-label={t('d.lib.agents.title')} />} className="overflow-hidden">
            <ul className="divide-y">
              {query.data.agents.map((agent) => (
                <li key={agent.name} className="space-y-1.5 px-4 py-3 text-[13px]">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{agent.name}</span>
                    {agent.model ? <Badge variant="primary">{agent.model}</Badge> : null}
                    {agent.tools.map((tool) => (
                      <Badge key={tool} variant="tag">
                        {tool}
                      </Badge>
                    ))}
                  </p>
                  <p className="text-muted-foreground">{agent.description}</p>
                  <p className="mono text-xs text-muted-foreground">{agent.path}</p>
                  <TextBlock summary={t('d.lib.show_text')} text={agent.body} />
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </LibraryGate>
    </div>
  );
}
