import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/page-fallback';
import { readCatalog } from '@/lib/catalog';

export default function VersionsPage() {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Versions</h1>
      <Suspense fallback={<ListFallback />}>
        <VersionList />
      </Suspense>
    </main>
  );
}

async function VersionList() {
  await connection();
  const { config, registry } = readCatalog();
  return (
    <>
      <p className="text-sm">
        Pinned registry snapshot <span className="font-mono">rules@{config.rulesVersion}</span>. Release tags are created with `acc release`.
      </p>
      <ul className="flex flex-col gap-1 text-sm">
        {registry.rules.map((rule) => (
          <li key={rule.id} className="flex justify-between rounded-md border px-3 py-2">
            <span>{rule.id}</span>
            <span className="font-mono text-xs text-muted-foreground">{rule.contentHash.slice(0, 12)}</span>
          </li>
        ))}
        {registry.skills.map((skill) => (
          <li key={skill.name} className="flex justify-between rounded-md border px-3 py-2">
            <span>{skill.name}</span>
            <span className="font-mono text-xs text-muted-foreground">{skill.contentHash.slice(0, 12)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
