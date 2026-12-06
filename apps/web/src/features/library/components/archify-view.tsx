'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Button } from '@acc/ui/components/button';
import { Tag } from '@acc/ui/components/tag';
import { Card } from '@acc/ui/components/card';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { buildArchifyDiagrams } from '@/features/library/server/actions';
import type { ArchifyPageData } from '@/features/library/server/archify';

/**
 * Library › Architecture: the Archify diagram of each registered workspace and the overview that links them. The diagram is a
 * standalone page from ACC's own cache, shown in a sandboxed iframe. Its drilldown and Back links stay inside that cache.
 */
export function ArchifyView({ data, selected }: { data: ArchifyPageData; selected: string }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const current = selected === 'overview' ? data.overview?.file : data.repos.find((repo) => repo.id === selected && repo.builtAt)?.file;
  const build = (workspaceId?: string) => {
    setNote('');
    start(async () => {
      const result = await buildArchifyDiagrams(workspaceId);
      setNote(result.message);
      router.refresh();
    });
  };
  return (
    <div data-page="archify" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Architecture</h1>
          <p className="text-[13px] text-muted-foreground">
            One Archify diagram per registered workspace, read from its code, and an overview that opens each one. Nothing is written into the repos: the files
            live in <span className="mono">{data.cacheDir}</span>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono hidden text-xs text-muted-foreground lg:inline">acc archify build</span>
          <Button type="button" disabled={pending || data.repos.length === 0} onClick={() => build()}>
            <Icon n="refresh" className={pending ? 'animate-spin' : ''} />
            {pending ? 'Building…' : 'Build all'}
          </Button>
        </div>
      </div>
      {note ? (
        <p className="text-xs whitespace-pre-wrap text-muted-foreground" role="status">
          {note}
        </p>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Card size="flat" render={<aside />} className="divide-y self-start" aria-label="Diagrams">
          <Link
            href="/library/archify"
            aria-current={selected === 'overview' ? 'page' : undefined}
            className="flex items-center gap-2 px-3 py-2.5 text-[13px] hover:bg-accent aria-[current=page]:bg-accent"
          >
            <Icon n="gitbranch" />
            <span className="flex-1 font-medium">Overview</span>
            {data.overview ? null : <Tag>not built</Tag>}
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
              {repo.builtAt ? null : <Tag>not built</Tag>}
              <Button size="compact" variant="outline" disabled={pending} onClick={() => build(repo.id)} title={`Build the diagram of ${repo.id}`}>
                {repo.builtAt ? 'Rebuild' : 'Build'}
              </Button>
            </div>
          ))}
          {data.repos.length === 0 ? <p className="px-3 py-4 text-xs text-muted-foreground">No registered workspace. Run acc sync in a repo.</p> : null}
        </Card>
        <Card size="flat" render={<section />} className="min-h-[70vh] overflow-hidden" aria-label="Diagram">
          {current ? (
            <iframe
              key={current}
              title={selected === 'overview' ? 'Overview diagram' : `${selected} diagram`}
              src={`/api/archify/${encodeURIComponent(current)}`}
              sandbox="allow-scripts allow-downloads"
              className="h-[75vh] w-full border-0 bg-background"
            />
          ) : (
            <div className="grid h-full min-h-[50vh] place-items-center p-6 text-center">
              <div>
                <Icon n="gitbranch" className="mx-auto size-8 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">{selected === 'overview' ? 'The overview is not built yet' : 'This diagram is not built yet'}</p>
                <p className="text-xs text-muted-foreground">
                  Press Build all, or Build next to a workspace. It analyses the code and can take a minute for a big repo.
                </p>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
