import { useState } from 'react';
import type { HookHealthRow } from '@acc/server-client/browser';
import { Html } from '@/components/common/Html';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { ToolCell } from '@/components/common/SessionChips';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Card } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tag } from '@/components/ui/tag';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { shortAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Hook health of the enabled tools (`acc hooks status`), collapsible, open by default. */
export function HookHealthTable({ rows, nowMs }: { rows: HookHealthRow[]; nowMs: number }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const ago = (iso: string | null) => (iso ? t('s.s.hh.ago', { x: shortAgo(iso, nowMs) }) : t('s.s.hh.never'));
  return (
    <Collapsible id="health" render={<Card size="flat" />} open={open} onOpenChange={setOpen}>
      <div className="flex items-center gap-2 px-4 py-3">
        <CollapsibleTrigger className="flex cursor-pointer list-none items-center gap-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <Icon n="chev" className={cn('size-4 transition-transform', open && 'rotate-90')} />
          <Html k="s.s.hh.t" as="h2" className="text-[15px] font-semibold" />
        </CollapsibleTrigger>
        <Tip k="hook_health" />
        <span className="mono ml-auto text-xs text-muted-foreground">acc hooks status</span>
      </div>
      <CollapsibleContent className="border-t">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <Html k="s.s.c.tool" />
              </TableHead>
              <TableHead>
                <Html k="s.s.c.repo" />
              </TableHead>
              <TableHead>
                <Html k="s.s.hh.scope" />
              </TableHead>
              <TableHead>
                <Html k="s.s.hh.last" />
              </TableHead>
              <TableHead className="text-right">p95</TableHead>
              <TableHead>
                <Html k="s.s.c.status" />
              </TableHead>
              <TableHead>
                <Html k="s.s.hh.todo" />
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((h) => (
              <TableRow key={`${h.tool}/${h.surface ?? ''}/${h.repo}`}>
                <TableCell>
                  <span className="flex items-center gap-1.5">
                    <ToolCell tool={h.tool} />
                    {h.surface ? <Tag>{h.surface === 'ide' ? 'IDE' : 'CLI'}</Tag> : null}
                  </span>
                </TableCell>
                <TableCell className="mono text-xs">
                  <R kind="repo">{h.repo}</R>
                </TableCell>
                <TableCell className="text-muted-foreground">{h.scope ? t(h.scope === 'user' ? 's.s.hh.scope.user' : 's.s.hh.scope.ws') : '—'}</TableCell>
                <TableCell className="text-muted-foreground">{ago(h.lastSeenAt)}</TableCell>
                <TableCell className="mono text-right text-xs">{h.p95Ms === null ? '—' : `${h.p95Ms} ms`}</TableCell>
                <TableCell>
                  {h.status === 'ok' ? (
                    <StatusBadge kind="synced">
                      <Icon n="check" />
                      {t('s.s.hh.ok')}
                    </StatusBadge>
                  ) : h.status === 'bad' ? (
                    <StatusBadge kind="drift">
                      <Icon n="alert" />
                      {t('s.s.hh.bad')}
                    </StatusBadge>
                  ) : (
                    <StatusBadge kind="disabled">
                      <Icon n="minus" />
                      {t('s.s.hh.off')}
                    </StatusBadge>
                  )}
                </TableCell>
                <TableCell className="text-[13px] text-muted-foreground">
                  {h.todo === 'none' ? t('s.s.hh.none') : t(`s.s.hh.${h.todo}` as MessageKey, { t: h.tool })}
                  {h.problem ? <span className="mono ml-1 text-xs">({h.problem})</span> : null}
                </TableCell>
              </TableRow>
            ))}
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-[13px] text-muted-foreground">
                  <Html k="s.s.hh.empty" />
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </CollapsibleContent>
    </Collapsible>
  );
}
