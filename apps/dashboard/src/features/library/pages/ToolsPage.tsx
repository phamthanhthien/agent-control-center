import { PageHeader } from '@/components/common/PageHeader';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { useToolsQuery } from '@/services/queries/library/useToolsQuery';
import { LibraryGate } from '../components/LibraryGate';

/** Library > Tools: the tool registry, what is installed on this machine, and where each tool is switched on. */
export function ToolsPage() {
  const { t } = useI18n();
  const query = useToolsQuery();
  const data = query.data;
  return (
    <div data-page="library-tools" className="space-y-4">
      <PageHeader
        size="md"
        title={t('d.lib.tools.title')}
        sub={t('d.lib.tools.sub')}
        actions={<span className="mono hidden text-xs text-muted-foreground lg:inline">acc tools list</span>}
      />
      <LibraryGate query={query}>
        {data?.error ? (
          <Card size="flat" render={<p role="alert" />} className="px-4 py-3 text-[13px] text-error">
            {data.error}
          </Card>
        ) : null}
        {data && data.tools.length === 0 && !data.error ? (
          <p className="rounded-lg border px-4 py-8 text-center text-[13px] text-muted-foreground">{t('d.lib.tools.none')}</p>
        ) : null}
        {data && data.tools.length > 0 ? (
          <Card size="flat" render={<section aria-label={t('d.lib.tools.title')} />} className="overflow-hidden">
            <ul className="divide-y">
              {data.tools.map((tool) => (
                <li key={tool.id} className="space-y-1.5 px-4 py-3 text-[13px]">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{tool.name}</span>
                    <span className="mono text-xs text-muted-foreground">
                      {tool.id} {tool.version}
                    </span>
                    {tool.kinds.map((kind) => (
                      <Badge key={kind} variant="tag">
                        {kind}
                      </Badge>
                    ))}
                    <StatusBadge kind={tool.installed ? 'synced' : 'disabled'}>
                      {tool.installed ? t('d.lib.tools.installed', { v: tool.installed }) : t('d.lib.tools.not_installed')}
                    </StatusBadge>
                    {tool.mcp ? <Badge variant="primary">{t('d.lib.tools.mcp', { transport: tool.mcp.transport })}</Badge> : null}
                  </p>
                  <p className="text-muted-foreground">{tool.description}</p>
                  <p className="mono text-xs text-muted-foreground">
                    {tool.install.method}
                    {tool.install.package ? ` · ${tool.install.package}` : ''}
                  </p>
                  {tool.workspaces.length > 0 ? (
                    <p className="flex flex-wrap gap-1.5">
                      {tool.workspaces.map((workspace) => (
                        <Badge key={workspace.id} variant={workspace.on ? 'tagOn' : 'tag'} title={workspace.on ? t('d.lib.tools.on') : t('d.lib.tools.off')}>
                          <R kind="repo">{workspace.id}</R>
                        </Badge>
                      ))}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </LibraryGate>
    </div>
  );
}
