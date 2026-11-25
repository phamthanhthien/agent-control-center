import { Suspense } from 'react';
import { connection } from 'next/server';
import { ConfirmAction } from '@/components/confirm-action';
import { DetailFallback } from '@/components/page-fallback';
import { toggleTarget } from '@/lib/actions';
import { readCatalog } from '@/lib/catalog';
import { renderMarkdown } from '@/lib/markdown';

export default function AgentsPage() {
  return (
    <main className="flex flex-col gap-6 p-6">
      <h1 className="text-xl font-semibold">Agents</h1>
      <Suspense fallback={<DetailFallback />}>
        <AgentsContent />
      </Suspense>
    </main>
  );
}

async function AgentsContent() {
  await connection();
  const { registry, targets } = readCatalog();
  return (
    <>
      <section className="flex flex-col gap-3">
        {registry.agents.map((agent) => (
          <article key={agent.name} className="rounded-lg border bg-card p-4">
            <h2 className="font-medium">{agent.name}</h2>
            <p className="text-sm text-muted-foreground">{agent.description}</p>
            <p className="mt-1 text-xs">Tools: {agent.tools.join(', ') || 'none'}</p>
            <div className="mt-3 text-sm" dangerouslySetInnerHTML={{ __html: renderMarkdown(agent.body) }} />
          </article>
        ))}
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Adapters</h2>
        <p className="text-sm text-muted-foreground">Enabling or disabling writes `enabled` in acc.config.yaml. The next sync picks it up.</p>
        <ul className="flex flex-col gap-2">
          {targets.map((target) => (
            <li key={target.id} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
              <span>
                {target.id} <span className="text-muted-foreground">{target.use}</span>
              </span>
              <ConfirmAction
                title={target.enabled ? `Disable ${target.id}` : `Enable ${target.id}`}
                description="This rewrites the enabled flag for this target in acc.config.yaml."
                command={`acc target ${target.enabled ? 'disable' : 'enable'} ${target.id}`}
                trigger={target.enabled ? 'Disable' : 'Enable'}
                action={toggleTarget.bind(null, target.id, !target.enabled)}
              />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
