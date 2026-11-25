import { connection } from 'next/server';
import { readCatalog } from '@/lib/catalog';
import { renderMarkdown } from '@/lib/markdown';

export default async function PromptsPage() {
  await connection();
  const { registry } = readCatalog();
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Prompts</h1>
      {registry.prompts.length === 0 ? <p className="text-sm text-muted-foreground">No prompts in registry/prompts.</p> : null}
      {registry.prompts.map((prompt) => (
        <article key={prompt.id} className="rounded-lg border bg-card p-4">
          <h2 className="font-medium">{prompt.title}</h2>
          <p className="text-sm text-muted-foreground">{prompt.description}</p>
          <div className="mt-3 text-sm" dangerouslySetInnerHTML={{ __html: renderMarkdown(prompt.body) }} />
        </article>
      ))}
    </main>
  );
}
