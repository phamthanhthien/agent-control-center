import { existsSync } from 'node:fs';
import path from 'node:path';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { speckitStatus } from '@acc/cli';
import { ConfirmAction } from '@/components/confirm-action';
import { ListFallback } from '@/components/page-fallback';
import { installSpeckit } from '@/lib/actions';
import { readDashboard } from '@/lib/dashboard';

export default function SpeckitPage() {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Spec Kit</h1>
      <Suspense fallback={<ListFallback />}>
        <SpeckitStatus />
      </Suspense>
    </main>
  );
}

async function SpeckitStatus() {
  await connection();
  const status = speckitStatus(process.cwd());
  const data = await readDashboard();
  return (
    <>
      <p className="text-sm">CLI: {status.specifyVersion ?? 'not installed'}</p>
      <p className="text-sm text-muted-foreground">Preset files: {status.presetFiles.join(', ') || 'none'}</p>
      {!status.specifyVersion ? <pre className="overflow-auto rounded-md border bg-card p-3 text-xs">{status.instructions}</pre> : null}
      <ul className="flex flex-col gap-2">
        {data.repos.map((repo) => {
          const installed = existsSync(path.join(repo.path, '.specify'));
          return (
            <li key={repo.id} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
              <span>
                <span data-redact>{repo.id}</span>{' '}
                <span className={installed ? 'text-synced' : 'text-muted-foreground'}>{installed ? 'preset present' : 'not installed'}</span>
              </span>
              <ConfirmAction
                title={`Install Spec Kit preset in ${repo.id}`}
                description="Runs specify preset add and extension add when the specify CLI is on PATH. Otherwise the result shows install instructions."
                command="specify preset add --dev registry/speckit/preset --priority 10"
                trigger="Install"
                action={installSpeckit.bind(null, repo.id)}
              />
            </li>
          );
        })}
      </ul>
    </>
  );
}
