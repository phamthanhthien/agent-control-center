import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/page-fallback';
import { readDashboard, readLocalMachine } from '@/lib/dashboard';

export default function MachinesPage() {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Machines</h1>
      <Suspense fallback={<ListFallback rows={3} />}>
        <MachineList />
      </Suspense>
    </main>
  );
}

async function MachineList() {
  await connection();
  const data = await readDashboard();
  const local = readLocalMachine();
  const ids = new Set(data.runs.map((run) => run.machineId));
  if (local) ids.add(local.machineId);
  const machines = [...ids].map((id) => ({
    id,
    hostname: local?.machineId === id ? local.hostname : id,
    platform: local?.machineId === id ? local.platform : 'unknown',
    runs: data.runs.filter((run) => run.machineId === id).length,
  }));
  if (machines.length === 0) {
    return <p className="text-sm text-muted-foreground">No machine yet. Run acc init.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {machines.map((machine) => (
        <li key={machine.id} className="rounded-lg border bg-card px-3 py-2 text-sm">
          <span data-redact className="font-medium">
            {machine.hostname}
          </span>
          <span className="ml-2 text-muted-foreground">
            {machine.platform} · {machine.runs} syncs · {machine.id}
          </span>
        </li>
      ))}
    </ul>
  );
}
