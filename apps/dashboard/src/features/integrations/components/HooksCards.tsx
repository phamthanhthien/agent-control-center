import { Icon } from '@/components/common/Icon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import type { McpData } from '@/services/api/integrations-types';

/** Hooks of the registry with their native event per adapter, and which hook file each adapter receives (apps/web `McpView`, hooks half). */
export function HooksCards({ data }: { data: McpData }) {
  const { t } = useI18n();
  const { hooks, hookAdapters } = data;
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card size="flat" render={<section aria-labelledby="h-hk" />} className="overflow-hidden xl:col-span-2">
        <div className="border-b px-4 py-3">
          <h2 id="h-hk" className="text-[15px] font-semibold">
            {t('d.mcp.hooks')}
            <Tip k="hooks" />
          </h2>
          <p className="text-xs text-muted-foreground">{t('d.hint.mh.hk')}</p>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('d.mcp.hook')}</TableHead>
              <TableHead>{t('d.mcp.canonical')}</TableHead>
              <TableHead>
                {t('d.mcp.native')}
                <Tip k="adapter" />
              </TableHead>
              <TableHead>{t('m.ws.c.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {hooks.map((hook) => (
              <TableRow key={`${hook.name}:${hook.event}`} className="hover:bg-accent/50">
                <TableCell>
                  <b>{hook.name}</b>
                  <p className="mono text-xs text-muted-foreground">{hook.command}</p>
                </TableCell>
                <TableCell className="mono text-xs">{hook.canonical}</TableCell>
                <TableCell className="text-xs">
                  <Tip k={`hook_${hook.event}`} as="span" className="mono">
                    {hook.event}
                  </Tip>
                </TableCell>
                <TableCell>
                  {hook.drift > 0 ? (
                    <StatusBadge kind="drift">
                      <Icon n="alert" />
                      {t('m.st.drift')} {hook.drift}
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
            {hooks.length === 0 ? (
              <TableRow>
                <TableCell className="text-muted-foreground" colSpan={4}>
                  {t('d.mcp.hooks_none')}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <div className="flex items-start gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
          <Icon n="alert" className="mt-0.5 text-drift" />
          <p>{t('d.mcp.hooks_note')}</p>
        </div>
      </Card>

      <Card size="flat" render={<section aria-labelledby="h-ad" />}>
        <div className="border-b px-4 py-3">
          <h2 id="h-ad" className="text-[15px] font-semibold">
            {t('d.mcp.hook_delivery')}
          </h2>
          <p className="text-xs text-muted-foreground">{t('d.hint.mh.ad')}</p>
        </div>
        <ul className="divide-y text-[13px]">
          {hookAdapters.map((adapter) => (
            <li key={adapter.name} className={`flex items-center gap-3 px-4 py-3 ${adapter.on ? '' : 'text-muted-foreground'}`.trim()}>
              <Badge variant={adapter.on ? 'deviceOn' : 'deviceOff'} size="device">
                {adapter.short}
              </Badge>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{adapter.name}</p>
                <p className="mono truncate text-xs text-muted-foreground">{adapter.path}</p>
              </div>
              {!adapter.on ? (
                <StatusBadge kind="disabled" tip="st_disabled">
                  <Icon n="minus" />
                  {t('m.st.disabled')}
                </StatusBadge>
              ) : adapter.drift > 0 ? (
                <StatusBadge kind="drift">
                  <Icon n="alert" />
                  {t('d.mcp.n_drift', { n: adapter.drift })}
                </StatusBadge>
              ) : (
                <StatusBadge kind="synced">
                  <Icon n="check" />
                  {t('d.mcp.n_hooks', { n: adapter.hooks })}
                </StatusBadge>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
