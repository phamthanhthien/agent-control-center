import { useState } from 'react';
import type { ArchifyPage } from '@acc/server-client/browser';
import { AppLink as Link } from '@/components/common/AppLink';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { archifyFileUrl } from '@/services/api/flow';
import { useBuildArchifyMutation } from '@/services/mutations/archify/useBuildArchifyMutation';
import { diagramFile } from '../lib/archify';

/**
 * Library > Architecture (apps/web `ArchifyView`): the Archify diagram of each registered workspace and the overview that links
 * them. The diagram is a standalone page from ACC's own cache, shown in a sandboxed iframe. Its drilldown and Back links stay
 * inside that cache.
 */
export function ArchifyView({ data, selected }: { data: ArchifyPage; selected: string }) {
  const { t, rich } = useI18n();
  const build = useBuildArchifyMutation();
  const [note, setNote] = useState('');
  const pending = build.isPending;
  const current = diagramFile(data, selected);
  const run = (workspaceId?: string) => {
    setNote('');
    build.mutate(workspaceId, {
      onSuccess: (result) => setNote(result.message),
      onError: (error) => setNote(error instanceof Error ? error.message : t('d.err.title')),
    });
  };
  return (
    <div data-page="archify" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0} className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('d.af.title')}</h1>
          <p className="text-[13px] text-muted-foreground">{rich('d.af.sub', { dir: <span className="mono">{data.cacheDir}</span> })}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono hidden text-xs text-muted-foreground lg:inline">acc archify build</span>
          <Button type="button" disabled={pending || data.repos.length === 0} onClick={() => run()}>
            <Icon n="refresh" className={pending ? 'animate-spin' : ''} />
            {pending ? t('d.af.building') : t('d.af.build_all')}
          </Button>
        </div>
      </SectionMotion>
      {note ? (
        <p className="text-xs whitespace-pre-wrap text-muted-foreground" role="status">
          {note}
        </p>
      ) : null}
      <SectionMotion index={1} className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Card size="flat" render={<aside />} className="divide-y self-start" aria-label={t('d.af.diagrams')}>
          <Link
            href="/library/archify"
            aria-current={selected === 'overview' ? 'page' : undefined}
            className="flex items-center gap-2 px-3 py-2.5 text-[13px] hover:bg-accent aria-[current=page]:bg-accent"
          >
            <Icon n="gitbranch" />
            <span className="flex-1 font-medium">{t('d.af.overview')}</span>
            {data.overview ? null : <Tag>{t('d.af.not_built')}</Tag>}
          </Link>
          {data.repos.map((repo) => (
            <div
              key={repo.id}
              className="flex items-center gap-2 px-3 py-2 text-[13px] aria-[current=page]:bg-accent"
              aria-current={selected === repo.id ? 'page' : undefined}
            >
              {repo.builtAt ? (
                <Link href={`/library/archify?repo=${encodeURIComponent(repo.id)}`} className="mono min-w-0 flex-1 truncate hover:underline">
                  <R kind="repo">{repo.id}</R>
                </Link>
              ) : (
                <span className="mono min-w-0 flex-1 truncate text-muted-foreground">
                  <R kind="repo">{repo.id}</R>
                </span>
              )}
              {repo.builtAt ? null : <Tag>{t('d.af.not_built')}</Tag>}
              <Button size="compact" variant="outline" disabled={pending} onClick={() => run(repo.id)} title={t('d.af.build_title', { id: repo.id })}>
                {repo.builtAt ? t('d.af.rebuild') : t('d.af.build')}
              </Button>
            </div>
          ))}
          {data.repos.length === 0 ? <p className="px-3 py-4 text-xs text-muted-foreground">{t('d.af.none')}</p> : null}
        </Card>
        <Card size="flat" render={<section />} className="min-h-[70vh] overflow-hidden" aria-label={t('d.af.diagram')}>
          {current ? (
            <iframe
              key={current}
              title={selected === 'overview' ? t('d.af.frame_overview') : t('d.af.frame_repo', { id: selected })}
              src={archifyFileUrl(current)}
              sandbox="allow-scripts allow-downloads"
              className="h-[75vh] w-full border-0 bg-background"
            />
          ) : (
            <div className="grid h-full min-h-[50vh] place-items-center p-6 text-center">
              <div>
                <Icon n="gitbranch" className="mx-auto size-8 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">{selected === 'overview' ? t('d.af.overview_missing') : t('d.af.diagram_missing')}</p>
                <p className="text-xs text-muted-foreground">{t('d.af.missing_hint')}</p>
              </div>
            </div>
          )}
        </Card>
      </SectionMotion>
    </div>
  );
}
