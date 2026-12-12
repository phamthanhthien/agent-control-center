/** A long text behind a native disclosure, so a list of prompts or agents stays short until one is opened. */
export function TextBlock({ summary, text }: { summary: string; text: string }) {
  return (
    <details className="group">
      <summary className="cursor-pointer text-xs text-primary select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        {summary}
      </summary>
      <pre className="mono mt-2 max-h-64 overflow-auto rounded-md border bg-muted/40 p-3 text-xs whitespace-pre-wrap">{text}</pre>
    </details>
  );
}
