import Link from 'next/link';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/page-fallback';
import { readCatalog } from '@/lib/catalog';

export default function RegistryPage({ searchParams }: { searchParams: Promise<{ mode?: string; scope?: string; flag?: string }> }) {
  const chip = (href: string, label: string) => (
    <Link href={href} className="rounded-md border px-2 py-1">
      {label}
    </Link>
  );
  return (
    <main className="flex flex-col gap-6 p-6">
      <h1 className="text-xl font-semibold">Rules and skills</h1>
      <div className="flex flex-wrap gap-2 text-xs">
        {chip('/registry', 'All')}
        {chip('/registry?mode=always', 'always')}
        {chip('/registry?mode=glob', 'glob')}
        {chip('/registry?mode=auto', 'auto')}
        {chip('/registry?mode=manual', 'manual')}
        {chip('/registry?scope=workspace', 'workspace')}
        {chip('/registry?scope=user', 'user')}
        {chip('/registry?flag=critical', 'critical')}
        {chip('/registry?flag=locked', 'locked')}
      </div>
      <Suspense fallback={<ListFallback rows={8} />}>
        <RegistryLists searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function RegistryLists({ searchParams }: { searchParams: Promise<{ mode?: string; scope?: string; flag?: string }> }) {
  await connection();
  const params = await searchParams;
  const { registry } = readCatalog();
  const rules = registry.rules.filter((rule) => {
    if (params.mode && rule.activation !== params.mode) return false;
    if (params.scope && rule.scope !== params.scope) return false;
    if (params.flag === 'critical' && !rule.critical) return false;
    if (params.flag === 'locked' && !rule.locked) return false;
    return true;
  });
  const skills = registry.skills.filter((skill) => !params.scope || skill.scope === params.scope);
  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Rules</h2>
        <ul className="flex flex-col gap-2">
          {rules.map((rule) => (
            <li key={rule.id}>
              <Link href={`/registry/rules/${rule.id}`} className="flex items-center justify-between rounded-lg border bg-card px-3 py-2">
                <span>{rule.title}</span>
                <span className="text-xs text-muted-foreground">
                  {rule.activation} · {rule.scope}
                  {rule.critical ? ' · critical' : ''}
                  {rule.locked ? ' · locked' : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Skills</h2>
        <ul className="flex flex-col gap-2">
          {skills.map((skill) => (
            <li key={skill.name}>
              <Link href={`/registry/skills/${skill.name}`} className="flex items-center justify-between rounded-lg border bg-card px-3 py-2">
                <span>{skill.name}</span>
                <span className="text-xs text-muted-foreground">
                  {skill.invocation} · {skill.scope}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
