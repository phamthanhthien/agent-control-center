const states = [
  ['Empty', 'No repositories yet. Run acc sync in a repo.'],
  ['Loading', 'A sync is running. The button shows Running…'],
  ['Synced', 'Every managed file matches its hash.'],
  ['Drift', 'A generated file on disk no longer matches the registry.'],
  ['Error', 'The last action failed. The message stays next to the button.'],
];

export default function StatesPage() {
  return (
    <main className="flex flex-col gap-3 p-6">
      <h1 className="text-xl font-semibold">UI states</h1>
      <ul className="flex flex-col gap-2">
        {states.map(([name, copy]) => (
          <li key={name} className="rounded-lg border bg-card px-3 py-2 text-sm">
            <span className="font-medium">{name}.</span> {copy}
          </li>
        ))}
      </ul>
    </main>
  );
}
