import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import type { SpeckitData } from '@/services/api/integrations-types';

/** Per workspace: whether Spec Kit is installed, with which integrations and preset; and the constitution beside it. */
export function SpeckitWorkspaces({ data }: { data: SpeckitData }) {
  const { t } = useI18n();
  const empty = (
    <TableRow>
      <TableCell className="text-muted-foreground" colSpan={4}>
        {t('d.sk.no_repos')}
      </TableCell>
    </TableRow>
  );
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card size="flat" render={<section aria-labelledby="h-int" />} className="overflow-hidden">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 id="h-int" className="text-[15px] font-semibold">
            {t('d.sk.int_title')}
          </h2>
          <span className="text-xs text-muted-foreground">{t('d.sk.int_key')}</span>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('d.sk.workspace')}</TableHead>
              <TableHead>{t('d.sk.integrations')}</TableHead>
              <TableHead>{t('d.sk.preset')}</TableHead>
              <TableHead>{t('d.ws.files')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.workspaces.map((ws) => (
              <TableRow key={ws.id} className={`${ws.pathMissing ? 'opacity-80' : ''} hover:bg-accent/50`}>
                <TableCell className="mono">
                  <R>{ws.id}</R>
                </TableCell>
                {ws.installed ? (
                  <>
                    <TableCell>
                      <span className="flex gap-1">
                        {ws.integrations.length === 0 ? <span className="text-xs text-muted-foreground">{DASH}</span> : null}
                        {ws.integrations.map((key) => (
                          <Tag key={key} className="mono">
                            {key}
                          </Tag>
                        ))}
                      </span>
                    </TableCell>
                    <TableCell className="mono text-xs">{ws.preset ?? DASH}</TableCell>
                    <TableCell>
                      <StatusBadge kind="disabled" title={t('d.sk.owns_tip')}>
                        <Icon n="minus" />
                        {t('d.sk.owns')}
                      </StatusBadge>
                    </TableCell>
                  </>
                ) : (
                  <>
                    <TableCell className="text-xs text-muted-foreground">{DASH}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{t('d.sk.not_installed_short')}</TableCell>
                    <TableCell>
                      {ws.pathMissing ? (
                        <StatusBadge kind="error">
                          <Icon n="x" />
                          {t('d.sk.path_missing')}
                        </StatusBadge>
                      ) : (
                        <span className="text-xs text-muted-foreground">{DASH}</span>
                      )}
                    </TableCell>
                  </>
                )}
              </TableRow>
            ))}
            {data.workspaces.length === 0 ? empty : null}
          </TableBody>
        </Table>
        <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">{t('d.sk.foreign')}</p>
      </Card>

      <Card size="flat" render={<section aria-labelledby="h-con" />} className="overflow-hidden">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 id="h-con" className="text-[15px] font-semibold">
            {t('d.sk.constitution')}
          </h2>
          <span className="mono text-xs text-muted-foreground">.specify/memory/constitution.md</span>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('d.sk.workspace')}</TableHead>
              <TableHead>{t('d.sk.version')}</TableHead>
              <TableHead>{t('d.sk.amended')}</TableHead>
              <TableHead>{t('m.ws.c.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.constitutions.map((c) => (
              <TableRow key={c.id} className="hover:bg-accent/50">
                <TableCell className="mono">
                  <R>{c.id}</R>
                </TableCell>
                <TableCell className={`mono ${c.version ? '' : 'text-muted-foreground'}`.trim()}>{c.version ?? DASH}</TableCell>
                <TableCell className="text-muted-foreground">{c.amended ?? DASH}</TableCell>
                <TableCell>
                  {c.status === 'present' ? (
                    <StatusBadge kind="synced">
                      <Icon n="check" />
                      {t('d.sk.present')}
                    </StatusBadge>
                  ) : c.status === 'behind' ? (
                    <StatusBadge kind="drift">
                      <Icon n="alert" />
                      {t('d.sk.behind', { v: c.latest ?? DASH })}
                    </StatusBadge>
                  ) : (
                    <StatusBadge kind="disabled">
                      <Icon n="minus" />
                      {t('d.sk.none')}
                    </StatusBadge>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {data.workspaces.length === 0 ? empty : null}
          </TableBody>
        </Table>
        <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">{t('d.sk.constitution_hint')}</p>
      </Card>
    </div>
  );
}
