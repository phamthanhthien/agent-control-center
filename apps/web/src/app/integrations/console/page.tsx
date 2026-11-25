export default function AgentConsolePage() {
  return (
    <main className="flex flex-col gap-3 p-6">
      <h1 className="text-xl font-semibold">Agent console</h1>
      <p className="text-sm text-muted-foreground">
        Coming soon. Sessions and tool calls will show here once telemetry is recorded. No agent is started from this page.
      </p>
      <div className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">No sessions yet.</div>
    </main>
  );
}
