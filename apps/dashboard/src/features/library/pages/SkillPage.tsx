import { Link, getRouteApi } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import type { MessageKey } from '@/configs/i18n';
import { ApiError } from '@/services/api/client';
import { useSkillQuery } from '@/services/queries/library/useSkillQuery';
import { useSwitchesQuery } from '@/services/queries/library/useSwitchesQuery';
import { ApplyBar } from '../components/ApplyBar';
import { NotFoundCard } from '../components/NotFoundCard';
import { SwitchControl } from '../components/SwitchControl';
import { SwitchState } from '../components/SwitchState';
import { WorkspaceSwitches } from '../components/WorkspaceSwitches';
import { useStagedSwitches } from '../hooks/useStagedSwitches';
import { formatBytes } from '../lib/format-bytes';
import { choiceOf, resultOf, storedChoice } from '../lib/switch-state';

const route = getRouteApi('/library/skills/$id');

/** One skill: the body and file list (read now, not with the list), where it is delivered, and its switches. */
export function SkillPage() {
  const { t } = useI18n();
  const { id } = route.useParams();
  const skill = useSkillQuery(id);
  // The row of this skill: the list is paged and the rows hold no bodies, so one request for the whole set (the server caps it at 500) finds it.
  const switches = useSwitchesQuery(0, 500);
  const staged = useStagedSwitches();
  if (skill.isPending) return <PageSkeleton cards={0} rows={6} />;
  if (skill.isError) {
    if (skill.error instanceof ApiError && skill.error.status === 404) return <NotFoundCard what={t('d.lib.skill.notfound')} id={id} back="/library/skills" />;
    return <ErrorState error={skill.error} onRetry={() => void skill.refetch()} />;
  }
  const detail = skill.data;
  const row = switches.data?.skills.find((item) => item.id === id);
  return (
    <div data-page="library-skill" className="space-y-4">
      <PageHeader
        size="md"
        title={detail.name}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant="tag">{detail.invocation}</Badge>
            <Badge variant="tag">{detail.scope}</Badge>
            {detail.tags.map((tag) => (
              <Badge key={tag} variant="tag">
                {tag}
              </Badge>
            ))}
          </span>
        }
        actions={
          <>
            <Button variant="secondary" render={<a href={detail.editorUrl} />} nativeButton={false}>
              <Icon n="pencil" />
              {t('d.lib.rule.edit')}
            </Button>
            <Button variant="secondary" render={<Link to="/library/skills" />} nativeButton={false}>
              <Icon n="arrow" className="rotate-180" />
              {t('d.lib.back_skills')}
            </Button>
          </>
        }
      />
      <p className="text-[13px] text-muted-foreground">{detail.description}</p>

      <Card size="flat" render={<section aria-labelledby="lib-skill-switch" />} className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
          <h2 id="lib-skill-switch" className="mr-auto text-[15px] font-semibold">
            {t('d.lib.switches')}
          </h2>
          {row && switches.data ? (
            <>
              <SwitchState result={resultOf(switches.data, row, null, staged.staged)} />
              <SwitchControl
                label={t('d.lib.global_for', { name: row.title })}
                value={choiceOf(row, null, staged.staged)}
                stored={storedChoice(row, null)}
                disabled={row.locked}
                onChange={(state) => staged.stage(row, null, state)}
              />
            </>
          ) : null}
        </div>
        {switches.isPending ? <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">…</p> : null}
        {switches.isError ? <p className="px-4 py-6 text-center text-[13px] text-error">{switches.error.message}</p> : null}
        {row && switches.data ? <WorkspaceSwitches data={switches.data} row={row} staged={staged.staged} onStage={staged.stage} /> : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card size="flat" render={<section aria-labelledby="lib-skill-body" />} className="overflow-hidden">
          <h2 id="lib-skill-body" className="border-b px-4 py-3 text-[15px] font-semibold">
            {t('d.lib.rule.body')}
          </h2>
          <pre className="mono max-h-[28rem] overflow-auto px-4 py-3 text-xs whitespace-pre-wrap">{detail.body}</pre>
        </Card>
        <Card size="flat" render={<section aria-labelledby="lib-skill-files" />} className="overflow-hidden">
          <h2 id="lib-skill-files" className="border-b px-4 py-3 text-[15px] font-semibold">
            {t('d.lib.skill.files', { n: detail.files.length, size: formatBytes(detail.totalBytes) })}
          </h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('d.lib.skill.file')}</TableHead>
                <TableHead>{t('d.lib.skill.role')}</TableHead>
                <TableHead className="text-right">{t('d.lib.skill.size')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {detail.files.map((file) => (
                <TableRow key={file.path}>
                  <TableCell className="mono text-xs">{file.path}</TableCell>
                  <TableCell className="text-muted-foreground">{t(`d.lib.skill.role_${file.role}` as MessageKey)}</TableCell>
                  <TableCell className="mono text-right text-xs">{formatBytes(file.bytes)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mono border-t px-4 py-2 text-xs text-muted-foreground">{detail.path}</p>
        </Card>
      </div>
      <ApplyBar changes={staged.changes} mutation={staged.mutation} onApply={staged.apply} onDiscard={staged.discard} />
    </div>
  );
}
