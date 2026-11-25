import { connection } from 'next/server';
import { listTargets } from '@acc/cli';

export default async function TargetsPage() {
  await connection();
  const targets = listTargets(process.cwd());
  return (
    <main className="flex flex-col gap-3 p-6">
      <h1 className="text-xl font-semibold">Targets</h1>
      <ul className="flex flex-col gap-2">
        {targets.map((target) => (
          <li key={target.id} className="flex justify-between rounded-lg border bg-card px-3 py-2 text-sm">
            <span>
              {target.id} <span className="text-muted-foreground">{target.use}</span>
            </span>
            <span className={target.enabled ? 'text-synced' : 'text-disabled'}>{target.enabled ? 'enabled' : 'disabled'}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">Turn adapters on or off from Registry → Agents. That writes acc.config.yaml after a confirm.</p>
    </main>
  );
}
