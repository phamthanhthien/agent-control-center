/* eslint-disable no-control-regex -- NUL marks the lifted code blocks while the text is split (same as apps/web). */
function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Small read-only markdown renderer. Input is escaped before any tags are added. */
export function renderMarkdown(source: string): string {
  const escaped = escapeHtml(source.trim());
  // Code blocks are lifted out first so blank lines inside them do not split the block.
  const blocks: string[] = [];
  const withCode = escaped.replace(/```[\w+-]*\n?([\s\S]*?)```/g, (_m, code: string) => {
    blocks.push(`<pre><code>${code}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  // Inline marks run on text that is already escaped, so no raw HTML can get in.
  const inline = (text: string): string => text.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  return withCode
    .split(/\n{2,}/)
    .map((block) => {
      const lifted = /^\u0000(\d+)\u0000$/.exec(block.trim());
      if (lifted) return blocks[Number(lifted[1])] ?? '';
      const lines = block.split('\n');
      if (lines.every((line) => line.startsWith('- ') || line.startsWith('* '))) {
        return `<ul>${lines.map((line) => `<li>${inline(line.slice(2))}</li>`).join('')}</ul>`;
      }
      const heading = /^(#{1,3}) (.*)$/.exec(lines[0] ?? '');
      if (heading && lines.length === 1) {
        const level = heading[1]?.length ?? 1;
        return `<h${level}>${inline(heading[2] ?? '')}</h${level}>`;
      }
      return `<p>${inline(lines.join('<br />'))}</p>`;
    })
    .join('\n')
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => blocks[Number(i)] ?? '');
}
