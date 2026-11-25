import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/page-fallback';
import { readDashboard } from '@/lib/dashboard';

export default function ActivityPage() {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Activity</h1>
      <Suspense fallback={<ListFallback rows={6} />}>
        <ActivityFeed />
      </Suspense>
    </main>
  );
}

async function ActivityFeed() {
  await connection();
  const data = await readDashboard();
  const runs = [...data.runs].sort((left, right) => (right.startedAt ?? '').localeCompare(left.startedAt ?? ''));
  return (
    <>
      <h2 className="text-sm font-semibold">Drift</h2>
      {data.events.length === 0 ? (
        <p className="text-sm text-muted-foreground">No drift events.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.events.map((event) => (
            <li key={event.id} className="flex justify-between rounded-lg border bg-card px-3 py-2 text-sm">
              <span>
                {event.workspaceId} · {event.detectedBy} · {event.path}
              </span>
              <span className="text-muted-foreground">{event.resolvedAt ?? 'open'}</span>
            </li>
          ))}
        </ul>
      )}
      {runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sync runs recorded.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {runs.map((run) => (
            <li key={run.id} className="flex justify-between rounded-lg border bg-card px-3 py-2 text-sm">
              <span>
                {run.workspaceId} · {run.result} · rules@{run.rulesVersion}
              </span>
              <span className="text-muted-foreground">{run.finishedAt ?? run.startedAt}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
