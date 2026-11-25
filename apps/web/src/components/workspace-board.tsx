'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, useReducedMotion } from 'motion/react';
import { PageTransitionShared } from '@/components/animate-ui/components/page-transition';
import { ConfirmAction } from '@/components/confirm-action';
import { restoreWorkspace, syncWorkspace } from '@/lib/actions';
import { Hint } from '@/components/hint';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { RepoRow } from '@/lib/dashboard';

export function WorkspaceBoard({ repos, tab }: { repos: RepoRow[]; tab: 'all' | 'drift' }) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const drifted = repos.filter((repo) => repo.drift > 0);

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        router.push(value === 'drift' ? '/workspaces?tab=drift' : '/workspaces');
      }}
    >
      <TabsList>
        <TabsTrigger value="all">All repos</TabsTrigger>
        <TabsTrigger value="drift">
          <Hint tip="st_drift">Drift</Hint>
        </TabsTrigger>
      </TabsList>
      <TabsContent value="all">
        <RepoList repos={repos} reduce={Boolean(reduce)} />
      </TabsContent>
      <TabsContent value="drift">
        <RepoList repos={drifted} reduce={Boolean(reduce)} confirm />
      </TabsContent>
    </Tabs>
  );
}

function RepoList({ repos, reduce, confirm = false }: { repos: RepoRow[]; reduce: boolean; confirm?: boolean }) {
  if (repos.length === 0) {
    return <p className="text-sm text-muted-foreground">No repositories yet. Run acc sync in a repo.</p>;
  }
  return (
    <motion.ul
      className="flex flex-col gap-2"
      initial={reduce ? false : 'hidden'}
      animate="show"
      variants={{ hidden: {}, show: { transition: { staggerChildren: 0.04 } } }}
    >
      {repos.map((repo) => (
        <motion.li key={repo.id} variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }}>
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2">
            <Link href={`/workspaces/${repo.id}`} className="min-w-0 flex-1">
              <PageTransitionShared name={`repo-${repo.id}`} className="font-medium">
                <span data-redact>{repo.id}</span>
              </PageTransitionShared>
            </Link>
            <span className={repo.drift > 0 ? 'text-xs text-drift' : 'text-xs text-synced'}>{repo.drift > 0 ? `${repo.drift} drift` : 'Synced'}</span>
            <ConfirmAction
              title="Sync this repo"
              description="Rewrite managed files from the registry. Only files ACC already tracks are touched."
              command={`acc sync ${repo.id}`}
              trigger="Sync"
              action={syncWorkspace.bind(null, repo.id)}
            />
            {confirm ? (
              <ConfirmAction
                title="Restore drifted files"
                description="Rewrite managed files from the registry. Only files ACC already tracks are touched."
                command={`acc restore ${repo.id}`}
                trigger="Restore"
                action={restoreWorkspace.bind(null, repo.id)}
              />
            ) : null}
          </div>
        </motion.li>
      ))}
    </motion.ul>
  );
}
