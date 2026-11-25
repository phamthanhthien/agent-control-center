export default function WorkflowPage() {
  return (
    <main className="flex flex-col gap-3 p-6">
      <h1 className="text-xl font-semibold">Workflow</h1>
      <p className="text-sm text-muted-foreground">
        Coming soon. Plan, implement, review, and finalize will run from registry skills. This view is read-only until those workflows are wired.
      </p>
      <ol className="list-decimal pl-5 text-sm">
        <li>plan</li>
        <li>implement</li>
        <li>review</li>
        <li>finalize</li>
      </ol>
      <button type="button" disabled className="w-fit rounded-md border px-3 py-1 text-sm text-disabled">
        Run workflow
      </button>
    </main>
  );
}
