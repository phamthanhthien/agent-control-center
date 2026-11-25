import Link from 'next/link';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { PageTransitionShared } from '@/components/animate-ui/components/page-transition';
import { ConfirmAction } from '@/components/confirm-action';
import { DetailFallback } from '@/components/page-fallback';
import { restoreWorkspace, syncWorkspace } from '@/lib/actions';
import { Hint } from '@/components/hint';
import { readRepo } from '@/lib/dashboard';

export default function RepoPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="flex flex-col gap-6 p-6">
      <Link href="/workspaces" transitionTypes={['nav-back']} className="text-sm text-muted-foreground">
        ← Back to workspaces
      </Link>
      <Suspense fallback={<DetailFallback />}>
        <RepoDetail params={params} />
      </Suspense>
    </main>
  );
}

async function RepoDetail({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const data = await readRepo(id);
  if (!data) notFound();
  const drifted = data.files.filter((file) => file.status === 'drift');
  return (
    <>
      <PageTransitionShared name={`repo-${data.repo.id}`}>
        <h1 className="text-xl font-semibold" data-redact>
          {data.repo.id}
        </h1>
      </PageTransitionShared>
      <p className="font-mono text-xs text-muted-foreground">{data.repo.path}</p>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">
          Adapters <Hint tip="delivery">delivery {data.repo.delivery}</Hint>
        </h2>
        <p className="text-sm">{data.targets.join(', ') || 'none enabled'}</p>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Rules</h2>
        <ul className="flex flex-col gap-1 text-sm">
          {data.rules.map((rule) => (
            <li key={rule.id} className="flex flex-wrap gap-2 rounded-md border px-3 py-2">
              <span>{rule.title}</span>
              <Hint tip={`mode_${rule.activation}`}>{rule.activation}</Hint>
              {rule.critical ? <Hint tip="flag_critical">critical</Hint> : null}
              {rule.locked ? <Hint tip="flag_locked">locked</Hint> : null}
              <span className="text-muted-foreground">{rule.via}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">
            <Hint tip="st_drift">Drift</Hint>
          </h2>
          <div className="flex gap-2">
            <ConfirmAction
              title="Sync this repo"
              description="Rewrite managed files from the registry. Only files ACC already tracks are touched."
              command={`acc sync ${data.repo.id}`}
              trigger="Sync"
              action={syncWorkspace.bind(null, data.repo.id)}
            />
            {drifted.length > 0 ? (
              <ConfirmAction
                title="Restore drifted files"
                description="Rewrite managed files from the registry. Only files ACC already tracks are touched."
                command={`acc restore ${data.repo.id}`}
                trigger="Restore"
                action={restoreWorkspace.bind(null, data.repo.id)}
              />
            ) : null}
          </div>
        </div>
        <ul className="flex flex-col gap-1 text-sm">
          {data.files.map((file) => (
            <li key={file.path} className="flex justify-between gap-4 rounded-md border px-3 py-2">
              <span className="truncate font-mono text-xs">{file.path}</span>
              <span className={file.status === 'drift' ? 'text-drift' : 'text-muted-foreground'}>
                {file.status} · {file.targetId} · {file.hash.slice(0, 7)}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Sync history</h2>
        <ul className="flex flex-col gap-1 text-sm">
          {data.events.map((event) => (
            <li key={event.id} className="flex justify-between rounded-md border px-3 py-2">
              <span>
                {event.detectedBy} · {event.path}
              </span>
              <span className="text-muted-foreground">{event.resolvedAt ?? 'open'}</span>
            </li>
          ))}
        </ul>
        <ul className="flex flex-col gap-1 text-sm">
          {data.runs.map((run) => (
            <li key={run.id} className="flex justify-between rounded-md border px-3 py-2">
              <span>
                {run.result} · rules@{run.rulesVersion}
              </span>
              <span className="text-muted-foreground">{run.finishedAt}</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="text-sm font-semibold">MCP and hooks</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Merged from registry/mcp/servers.yaml and registry/hooks into each adapter config. Commands stay in those files.
        </p>
      </section>
    </>
  );
}
