function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Small read-only markdown renderer. Input is escaped before any tags are added. */
export function renderMarkdown(source: string): string {
  const escaped = escapeHtml(source.trim());
  const withCode = escaped.replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>');
  return withCode
    .split(/\n{2,}/)
    .map((block) => {
      if (block.startsWith('<pre>')) return block;
      const lines = block.split('\n');
      if (lines.every((line) => line.startsWith('- '))) {
        return `<ul>${lines.map((line) => `<li>${line.slice(2)}</li>`).join('')}</ul>`;
      }
      const heading = /^(#{1,3}) (.*)$/.exec(lines[0] ?? '');
      if (heading && lines.length === 1) {
        const level = heading[1]?.length ?? 1;
        return `<h${level}>${heading[2]}</h${level}>`;
      }
      return `<p>${lines.join('<br />')}</p>`;
    })
    .join('\n');
}
