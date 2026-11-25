import Link from 'next/link';
import path from 'node:path';
import { homedir } from 'node:os';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { replaceRegistryIndex, searchRegistryIndex } from '@acc/db';
import { ListFallback } from '@/components/page-fallback';
import { readCatalog } from '@/lib/catalog';

export default function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Search</h1>
      <Suspense fallback={<ListFallback />}>
        <SearchResults searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function SearchResults({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await connection();
  const params = await searchParams;
  const query = params.q ?? '';
  const { registry } = readCatalog();
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  const docs = [
    ...registry.rules.map((rule) => ({ id: rule.id, kind: 'rule', title: rule.title, body: rule.body })),
    ...registry.skills.map((skill) => ({ id: skill.name, kind: 'skill', title: skill.name, body: skill.body })),
    ...registry.prompts.map((prompt) => ({ id: prompt.id, kind: 'prompt', title: prompt.title, body: prompt.body })),
  ];
  let hits: { id: string; kind: string; title: string }[] = [];
  let error = '';
  try {
    replaceRegistryIndex(file, docs);
    hits = query ? searchRegistryIndex(file, query) : [];
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Search index failed';
  }
  return (
    <>
      <form className="flex gap-2">
        <input name="q" defaultValue={query} placeholder="Search rules, skills, prompts" className="h-8 w-72 rounded-md border bg-card px-2 text-sm" />
        <button type="submit" className="rounded-md border px-3 text-sm">
          Search
        </button>
      </form>
      {error ? <p className="text-sm text-error">{error}</p> : null}
      <ul className="flex flex-col gap-2">
        {hits.map((hit) => {
          const href = hit.kind === 'rule' ? `/registry/rules/${hit.id}` : hit.kind === 'skill' ? `/registry/skills/${hit.id}` : '/registry/prompts';
          return (
            <li key={`${hit.kind}-${hit.id}`}>
              <Link href={href} className="flex justify-between rounded-lg border bg-card px-3 py-2 text-sm">
                <span>{hit.title}</span>
                <span className="text-xs text-muted-foreground">{hit.kind}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {query && hits.length === 0 && !error ? <p className="text-sm text-muted-foreground">No matches.</p> : null}
    </>
  );
}
