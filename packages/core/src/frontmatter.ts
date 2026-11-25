import { parse as parseYaml } from 'yaml';

export interface FrontmatterDocument {
  data: Record<string, unknown>;
  body: string;
}

export function splitFrontmatter(source: string): FrontmatterDocument {
  const text = source.replace(/^\uFEFF/, '');
  if (!text.startsWith('---\n') && !text.startsWith('---\r\n')) {
    return { data: {}, body: text.replace(/^\n/, '') };
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) {
    throw new Error('Frontmatter block was opened but not closed');
  }
  const parsed = parseYaml(match[1] ?? '') as unknown;
  if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) {
    throw new Error('Frontmatter must be a YAML mapping');
  }
  const data = (parsed ?? {}) as Record<string, unknown>;
  return { data, body: text.slice(match[0].length) };
}
