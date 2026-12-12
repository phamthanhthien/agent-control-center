import { Link } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { CopyLabelButton } from '@/components/common/CopyLabelButton';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { RepoStatusChip } from '@/components/common/RepoStatusChip';
import { Tip } from '@/components/common/Tip';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import { deliveryLabel, modeLabel, type Repo } from '../lib/workspaces-state';
import { AdapterIcons } from './AdapterIcons';

const MODE_TIP: Record<string, string> = { full: 'mode_full', hybrid: 'mode_hybrid', 'mcp-only': 'mode_mcp' };

/** The workspace list: one row per repo, a link to its page, and the command that syncs it. */
export function ReposTable({ repos, nowMs, enabled }: { repos: Repo[]; nowMs: number; enabled: readonly string[] }) {
  const { t } = useI18n();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('m.ws.c.status')}</TableHead>
          <TableHead>{t('m.ws.c.repo')}</TableHead>
          <TableHead>
            <span>{t('m.ws.c.adapters')}</span>
            <Tip k="adapters_count" />
          </TableHead>
          <TableHead>
            <span>{t('m.ws.c.content')}</span>
            <Tip k="content" />
          </TableHead>
          <TableHead>
            {t('d.ws.delivery')}
            <Tip k="delivery" />
          </TableHead>
          <TableHead>
            <span>{t('m.ws.c.rules')}</span>
            <Tip k="rulesver" />
          </TableHead>
          <TableHead>
            <span>{t('m.ws.c.last')}</span>
            <Tip k="last_sync" /> {'\u00b7'} <span>{t('m.ws.c.machine')}</span>
            <Tip k="machine" />
          </TableHead>
          <TableHead>
            <span className="sr-only">{t('m.ws.c.action')}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {repos.map((repo) => {
          const mode = modeLabel(repo.contentMode);
          const delivery = deliveryLabel(repo.delivery);
          return (
            <TableRow key={repo.id} className="hover:bg-accent/50">
              <TableCell className="py-2">
                <RepoStatusChip status={repo.status} drift={repo.drift} />
              </TableCell>
              <TableCell className="py-2">
                <Link
                  to="/workspaces/$id"
                  params={{ id: repo.id }}
                  className="mono font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <R>{repo.id}</R>
                </Link>
                {repo.projectOnly ? <span className="ml-2 rounded-sm border px-1.5 text-[11px] text-muted-foreground">{t('d.ws.project_only')}</span> : null}
                <p className="mono text-xs text-muted-foreground">
                  <R>{repo.path}</R>
                </p>
              </TableCell>
              <TableCell className="py-2">
                <AdapterIcons adapters={repo.adapters} enabled={enabled} />
              </TableCell>
              <TableCell className="mono py-2">
                <Tip k={MODE_TIP[mode] ?? 'content'}>{mode}</Tip>
              </TableCell>
              <TableCell className="py-2 text-xs">
                <Tip k={`delivery_${delivery === 'committed' ? 'committed' : 'local'}`}>{delivery}</Tip>
              </TableCell>
              <TableCell className="mono py-2">{repo.rulesVersion ?? DASH}</TableCell>
              <TableCell className="py-2 text-xs">
                <Ago iso={repo.lastSyncAt} nowMs={nowMs} />
                <p className="mono text-muted-foreground">{repo.lastMachine ? <R kind="machine">{repo.lastMachine}</R> : DASH}</p>
              </TableCell>
              <TableCell className="py-2 text-right">
                <div className="inline-flex items-center justify-end gap-1">
                  <CopyLabelButton text={`acc sync ${repo.id}`} label={t('d.ws.copy_sync', { r: repo.id })} />
                  <Button
                    variant="secondary"
                    render={<Link to="/workspaces/$id" params={{ id: repo.id }} />}
                    nativeButton={false}
                    aria-label={t('d.ws.open', { r: repo.id })}
                  >
                    <Icon n="chev" />
                    {t('d.ws.open_short')}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
