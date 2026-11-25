import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { findAccRoot } from '@acc/cli';
import { DetailFallback } from '@/components/page-fallback';
import { saveSettings } from '@/lib/actions';

export default function SettingsPage() {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Settings</h1>
      <p className="text-sm text-muted-foreground">
        Theme, language, and redact are in the top bar and stored in this browser. Port and paths are saved under ~/.acc.
      </p>
      <Suspense fallback={<DetailFallback />}>
        <SettingsForm />
      </Suspense>
    </main>
  );
}

async function SettingsForm() {
  await connection();
  const home = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
  const settingsFile = path.join(home, 'settings.yaml');
  const current = existsSync(settingsFile) ? readFileSync(settingsFile, 'utf8') : 'port: 3000\n';
  const port = /^port:\s*(\d+)/m.exec(current)?.[1] ?? '3000';
  return (
    <>
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
        <dt className="text-muted-foreground">ACC home</dt>
        <dd className="font-mono text-xs">{home}</dd>
        <dt className="text-muted-foreground">Registry</dt>
        <dd className="font-mono text-xs">{findAccRoot(process.cwd())}</dd>
      </dl>
      <form action={saveSettings} className="flex flex-col gap-2 text-sm">
        <label className="flex items-center gap-2">
          Port
          <input name="port" defaultValue={port} className="h-8 w-24 rounded-md border bg-card px-2" />
        </label>
        <button type="submit" className="w-fit rounded-md border px-3 py-1">
          Save
        </button>
      </form>
    </>
  );
}
