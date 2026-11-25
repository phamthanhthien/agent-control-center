import { connection } from 'next/server';
import { ConfirmAction } from '@/components/confirm-action';
import { runInit } from '@/lib/actions';

const steps = ['Check Node 22.13 or newer', 'Create ~/.acc/machine.yaml and acc.db', 'Run acc sync in a repo'];

export default async function OnboardingPage() {
  await connection();
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Onboarding</h1>
      <ol className="list-decimal pl-5 text-sm">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <ConfirmAction
        title="Initialize this machine"
        description="Writes ~/.acc/machine.yaml and creates the SQLite database. It does not change other repos."
        command="acc init"
        trigger="Run acc init"
        action={runInit}
      />
    </main>
  );
}
