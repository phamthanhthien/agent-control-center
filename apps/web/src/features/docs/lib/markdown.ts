/*
 * Small markdown parser for docs/features/<lang>/*.md. It reads the subset the docs use (front matter, headings, paragraphs,
 * nested lists, pipe tables, fenced code, blockquotes, bold, italic, inline code, links) and returns plain data, so
 * the page renders React elements and never injects HTML.
 */

export type Inline =
  | { k: 'text'; text: string }
  | { k: 'code'; text: string }
  | { k: 'strong'; children: Inline[] }
  | { k: 'em'; children: Inline[] }
  | { k: 'link'; href: string; children: Inline[] };

export type ListItem = { inline: Inline[]; children: Block[] };

export type Block =
  | { t: 'heading'; level: number; id: string; text: string; inline: Inline[] }
  | { t: 'p'; inline: Inline[] }
  | { t: 'list'; ordered: boolean; items: ListItem[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'hr' };

export type DocHeading = { level: number; id: string; text: string };

export type DocMeta = { title?: string; order?: number; summary?: string; icon?: string };

export type ParsedDoc = { meta: DocMeta; blocks: Block[]; headings: DocHeading[] };

/** Anchor of a heading: lower case, no diacritics, words joined by dashes. Repeated ids get -2, -3, ... */
export function slugify(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

export function splitFrontMatter(source: string): { meta: DocMeta; body: string } {
  const text = source.replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) return { meta: {}, body: text };
  const meta: DocMeta = {};
  for (const line of (match[1] ?? '').split('\n')) {
    const pair = /^(\w+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const [, key, value = ''] = pair;
    if (key === 'title') meta.title = value.trim();
    else if (key === 'summary') meta.summary = value.trim();
    else if (key === 'icon') meta.icon = value.trim();
    else if (key === 'order') meta.order = Number(value);
  }
  return { meta, body: text.slice(match[0].length) };
}

// Inline marks are read left to right: the earliest opening mark wins and its content is parsed again.
const INLINE = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+?)\*\*|\*([^*\n]+?)\*/;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest.length > 0) {
    const m = INLINE.exec(rest);
    if (!m) {
      out.push({ k: 'text', text: rest });
      break;
    }
    if (m.index > 0) out.push({ k: 'text', text: rest.slice(0, m.index) });
    if (m[1] !== undefined) out.push({ k: 'code', text: m[1] });
    else if (m[2] !== undefined) out.push({ k: 'link', href: m[3] ?? '', children: parseInline(m[2]) });
    else if (m[4] !== undefined) out.push({ k: 'strong', children: parseInline(m[4]) });
    else out.push({ k: 'em', children: parseInline(m[5] ?? '') });
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

/** Plain text of inline nodes (heading ids, search). */
export function inlineText(nodes: Inline[]): string {
  return nodes.map((node) => (node.k === 'text' || node.k === 'code' ? node.text : inlineText(node.children))).join('');
}

const FENCE = /^```\s*([\w+-]*)\s*$/;
const BULLET = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let inCode = false;
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] ?? '';
    if (ch === '\\' && body[i + 1] === '|') {
      cell += '|';
      i += 1;
    } else if (ch === '`') {
      inCode = !inCode;
      cell += ch;
    } else if (ch === '|' && !inCode) {
      cells.push(cell.trim());
      cell = '';
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

const isTableSeparator = (line: string): boolean => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes('-');

function parseList(lines: string[], start: number, ids: Map<string, number>): { block: Block; next: number } {
  const first = BULLET.exec(lines[start] ?? '');
  const baseIndent = first?.[1]?.length ?? 0;
  const ordered = /^\d/.test(first?.[2] ?? '');
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = BULLET.exec(lines[i] ?? '');
    if (!m || (m[1]?.length ?? 0) !== baseIndent) break;
    let text = m[3] ?? '';
    const nested: string[] = [];
    i += 1;
    // Lines indented deeper than the bullet belong to this item: a nested list or the item's continuation.
    while (i < lines.length) {
      const line = lines[i] ?? '';
      if (line.trim() === '') {
        if (/^\s{2,}\S/.test(lines[i + 1] ?? '') && (lines[i + 1]?.search(/\S/) ?? 0) > baseIndent) {
          nested.push('');
          i += 1;
          continue;
        }
        break;
      }
      const indent = line.search(/\S/);
      if (indent <= baseIndent) break;
      nested.push(line);
      i += 1;
    }
    const children: Block[] = [];
    const bulletAt = nested.findIndex((line) => BULLET.test(line));
    const continuation = bulletAt === -1 ? nested : nested.slice(0, bulletAt);
    if (continuation.length > 0)
      text += ` ${continuation
        .map((line) => line.trim())
        .join(' ')
        .trim()}`;
    if (bulletAt !== -1) children.push(...parseBlocks(nested.slice(bulletAt), ids));
    items.push({ inline: parseInline(text.trim()), children });
  }
  return { block: { t: 'list', ordered, items }, next: i };
}

function parseBlocks(lines: string[], ids: Map<string, number>): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? '')) {
        body.push(lines[i] ?? '');
        i += 1;
      }
      i += 1;
      blocks.push({ t: 'code', lang: fence[1] ?? '', text: body.join('\n') });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const inline = parseInline(heading[2] ?? '');
      const text = inlineText(inline);
      const base = slugify(text);
      const seen = ids.get(base) ?? 0;
      ids.set(base, seen + 1);
      blocks.push({ t: 'heading', level: heading[1]?.length ?? 1, id: seen === 0 ? base : `${base}-${seen + 1}`, text, inline });
      i += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push({ t: 'hr' });
      i += 1;
      continue;
    }
    if (line.startsWith('>')) {
      const quoted: string[] = [];
      while (i < lines.length && (lines[i] ?? '').startsWith('>')) {
        quoted.push((lines[i] ?? '').replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ t: 'quote', blocks: parseBlocks(quoted, ids) });
      continue;
    }
    if (line.includes('|') && isTableSeparator(lines[i + 1] ?? '')) {
      const head = splitRow(line).map(parseInline);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim() !== '') {
        rows.push(splitRow(lines[i] ?? '').map(parseInline));
        i += 1;
      }
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    if (BULLET.test(line)) {
      const list = parseList(lines, i, ids);
      blocks.push(list.block);
      i = list.next;
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length) {
      const current = lines[i] ?? '';
      if (current.trim() === '' || FENCE.test(current) || /^#{1,6}\s/.test(current) || BULLET.test(current) || current.startsWith('>')) break;
      if (current.includes('|') && isTableSeparator(lines[i + 1] ?? '')) break;
      paragraph.push(current.trim());
      i += 1;
    }
    blocks.push({ t: 'p', inline: parseInline(paragraph.join(' ')) });
  }
  return blocks;
}

export function parseDoc(source: string): ParsedDoc {
  const { meta, body } = splitFrontMatter(source);
  const blocks = parseBlocks(body.split('\n'), new Map());
  const headings: DocHeading[] = [];
  const walk = (list: Block[]) => {
    for (const block of list) {
      if (block.t === 'heading') headings.push({ level: block.level, id: block.id, text: block.text });
      else if (block.t === 'quote') walk(block.blocks);
    }
  };
  walk(blocks);
  return { meta, blocks, headings };
}

/**
 * Where a link in a doc goes. `./memory.md#x` is another doc (`/docs/memory#x`), `/route` is an app route, `#x` stays
 * on the page and `https://` is external.
 */
export function resolveDocHref(href: string): { href: string; external: boolean } {
  if (/^https?:\/\//.test(href)) return { href, external: true };
  const file = /^\.\/([\w-]+)\.md(#.*)?$/.exec(href);
  if (file) return { href: `/docs/${file[1]}${file[2] ?? ''}`, external: false };
  return { href, external: false };
}
