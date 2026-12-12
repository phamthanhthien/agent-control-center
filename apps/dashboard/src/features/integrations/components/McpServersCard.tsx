import { Icon } from '@/components/common/Icon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import type { McpData } from '@/services/api/integrations-types';

/** MCP servers of the registry, the adapters they are delivered to, and the status of each (apps/web `McpView`, servers half). */
export function McpServersCard({ data }: { data: McpData }) {
  const { t } = useI18n();
  const { adapters, servers } = data;
  return (
    <Card size="flat" render={<section aria-labelledby="h-mcp" />} className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div>
          <h2 id="h-mcp" className="text-[15px] font-semibold">
            {t('d.mcp.servers')}
          </h2>
          <p className="text-xs text-muted-foreground">{t('d.hint.mh.mcp')}</p>
        </div>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          {t('d.mcp.delivery')}:
          {adapters.map((adapter) => (
            <span key={adapter.id} className="contents">
              <Badge variant={adapter.on ? 'deviceOn' : 'deviceOff'} size="device">
                {adapter.short}
              </Badge>
              {adapter.name}{' '}
            </span>
          ))}
        </p>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('d.mcp.server')}</TableHead>
            <TableHead>
              {t('d.mcp.transport')}
              <Tip k="transport" />
            </TableHead>
            <TableHead>{t('d.mcp.command')}</TableHead>
            <TableHead>{t('d.mcp.env')}</TableHead>
            <TableHead>{t('d.mcp.profiles')}</TableHead>
            <TableHead>
              {t('d.mcp.delivery')}
              <Tip k="delivery" />
            </TableHead>
            <TableHead>{t('m.ws.c.status')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {servers.map((server) => (
            <TableRow key={server.id} className={`${server.enabled ? '' : 'text-muted-foreground'} hover:bg-accent/50`}>
              <TableCell>
                <b>{server.id}</b>
                {server.source ? (
                  <>
                    {' '}
                    <Tag className="text-primary">{t('d.mcp.source')}</Tag>
                  </>
                ) : null}
              </TableCell>
              <TableCell>
                <Tip k={`transport_${server.transport}`}>{server.transport}</Tip>
              </TableCell>
              <TableCell className="mono text-xs">{server.command}</TableCell>
              <TableCell className="text-muted-foreground">
                {server.env.length === 0 ? DASH : null}
                {server.env.map((name) => (
                  <span key={name} className="mono mr-1 text-xs">{`\${env:${name}}`}</span>
                ))}
              </TableCell>
              <TableCell>
                {server.profiles.length === 0 ? <Tag>{DASH}</Tag> : null}
                {server.profiles.map((profile) => (
                  <span key={profile}>
                    <Tag>{profile}</Tag>{' '}
                  </span>
                ))}
                {server.scopeUser ? <Tag>{t('d.mcp.scope_user')}</Tag> : null}
              </TableCell>
              <TableCell>
                <span className="inline-flex gap-1">
                  {adapters.map((adapter, index) => (
                    <Badge key={adapter.id} variant={(server.delivery[index] ?? false) ? 'deviceOn' : 'deviceOff'} size="device">
                      {adapter.short}
                    </Badge>
                  ))}
                </span>
              </TableCell>
              <TableCell>
                {!server.enabled ? (
                  <StatusBadge kind="disabled" tip="st_disabled">
                    <Icon n="minus" />
                    {t('m.st.disabled')}
                  </StatusBadge>
                ) : server.lint ? (
                  <StatusBadge kind="error">
                    <Icon n="x" />
                    {server.lint}
                  </StatusBadge>
                ) : (
                  <StatusBadge kind="synced" tip="st_synced">
                    <Icon n="check" />
                    {t('m.st.synced')}
                  </StatusBadge>
                )}
              </TableCell>
            </TableRow>
          ))}
          {servers.length === 0 ? (
            <TableRow>
              <TableCell className="text-muted-foreground" colSpan={7}>
                {t('d.mcp.servers_none')}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">{t('d.mcp.secrets')}</p>
    </Card>
  );
}
