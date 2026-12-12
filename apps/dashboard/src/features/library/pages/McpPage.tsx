import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { useMcpQuery } from '@/services/queries/library/useMcpQuery';
import { LibraryGate } from '../components/LibraryGate';

/** Library > MCP: the MCP servers of the registry, which tools receive them, and the hooks ACC installs. */
export function McpPage() {
  const { t } = useI18n();
  const query = useMcpQuery();
  const data = query.data;
  return (
    <div data-page="library-mcp" className="space-y-4">
      <PageHeader size="md" title={t('d.lib.mcp.title')} sub={t('d.lib.mcp.sub')} />
      <LibraryGate query={query}>
        {data ? (
          <>
            {data.lint.length > 0 ? (
              <Card size="flat" render={<section aria-label={t('d.lib.mcp.lint')} role="alert" />} className="space-y-1 px-4 py-3 text-[13px]">
                {data.lint.map((issue, index) => (
                  <p key={index} className="text-drift">
                    <span className="mono text-xs">{issue.file}</span> {issue.message}
                  </p>
                ))}
              </Card>
            ) : null}
            <Card size="flat" render={<section aria-labelledby="lib-mcp-servers" />} className="overflow-hidden">
              <h2 id="lib-mcp-servers" className="border-b px-4 py-3 text-[15px] font-semibold">
                {t('d.lib.mcp.servers', { n: data.servers.length })}
              </h2>
              {data.servers.length === 0 ? (
                <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">{t('d.lib.mcp.none')}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('d.lib.mcp.c.server')}</TableHead>
                      <TableHead>{t('d.lib.mcp.c.command')}</TableHead>
                      {data.adapters.map((adapter) => (
                        <TableHead key={adapter.id} className="text-center" title={adapter.name}>
                          {adapter.short}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.servers.map((server) => (
                      <TableRow key={server.id}>
                        <TableCell className="whitespace-normal">
                          <span className="mono text-xs font-medium">{server.id}</span> <Badge variant="tag">{server.transport}</Badge>{' '}
                          {server.enabled ? null : <StatusBadge kind="disabled">{t('d.lib.mcp.off')}</StatusBadge>}{' '}
                          {server.lint ? <Badge variant="drift">{server.lint}</Badge> : null}
                          {server.env.length > 0 ? <span className="mono block text-xs text-muted-foreground">{server.env.join(', ')}</span> : null}
                        </TableCell>
                        <TableCell className="mono max-w-[40ch] truncate text-xs" title={server.command}>
                          {server.command}
                        </TableCell>
                        {server.delivery.map((on, index) => (
                          <TableCell key={data.adapters[index]?.id ?? index} className="text-center">
                            {on ? '\u2713' : '—'}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Card>
            <Card size="flat" render={<section aria-labelledby="lib-mcp-hooks" />} className="overflow-hidden">
              <h2 id="lib-mcp-hooks" className="border-b px-4 py-3 text-[15px] font-semibold">
                {t('d.lib.mcp.hooks', { n: data.hooks.length })}
              </h2>
              {data.hooks.length === 0 ? (
                <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('d.lib.mcp.hooks_none')}</p>
              ) : (
                <ul className="divide-y">
                  {data.hooks.map((hook, index) => (
                    <li key={`${hook.name}-${index}`} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]">
                      <span className="mono text-xs font-medium">{hook.name}</span>
                      <Badge variant="tag">{hook.canonical}</Badge>
                      <span className="mono min-w-0 flex-1 truncate text-xs text-muted-foreground" title={hook.command}>
                        {hook.command}
                      </span>
                      {hook.drift > 0 ? <Badge variant="drift">{t('d.lib.mcp.drift', { n: hook.drift })}</Badge> : null}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        ) : null}
      </LibraryGate>
    </div>
  );
}
