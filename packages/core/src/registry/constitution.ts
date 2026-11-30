import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Where Spec Kit keeps a repo's constitution. */
export const CONSTITUTION_PATH = '.specify/memory/constitution.md';

export interface ConstitutionHeading {
  level: number;
  text: string;
}

function outsideFences(markdown: string): string[] {
  const lines: string[] = [];
  let fenced = false;
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced) lines.push(line);
  }
  return lines;
}

/** Markdown headings, in order, without the ones inside code fences. */
export function markdownHeadings(markdown: string): ConstitutionHeading[] {
  const headings: ConstitutionHeading[] = [];
  for (const line of outsideFences(markdown)) {
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) headings.push({ level: match[1]?.length ?? 1, text: (match[2] ?? '').trim() });
  }
  return headings;
}

/** Lowercase, no markdown punctuation, single spaces. Roman or arabic numbering in front of a heading is dropped by `normalizeHeading`. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_>#|~]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeHeading(text: string): string {
  return normalizeText(text.replace(/^\s*(?:[ivxlcdm]+|\d+)[.)]\s+/i, '').replace(/^section\s+\d+\s*[:.-]?\s*/i, ''));
}

export function readConstitution(workspacePath: string): string | null {
  const file = path.join(workspacePath, CONSTITUTION_PATH);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

const MIN_HEADING_CHARS = 8;
/** Paragraphs shorter than this are too generic to count as a repeat. */
export const MIN_PARAGRAPH_CHARS = 120;

function paragraphs(markdown: string): string[] {
  return outsideFences(markdown)
    .join('\n')
    .split(/\n\s*\n/)
    .map((block) =>
      block
        .split('\n')
        .filter((line) => !/^\s*#{1,6}\s/.test(line))
        .join(' ')
    )
    .map(normalizeText)
    .filter((block) => block.length >= MIN_PARAGRAPH_CHARS);
}

export interface ConstitutionOverlap {
  kind: 'heading' | 'paragraph';
  text: string;
}

/** Headings and long paragraphs of a rule body that also appear in the constitution. Simple normalised-text match. */
export function constitutionOverlaps(ruleBody: string, constitution: string): ConstitutionOverlap[] {
  const out: ConstitutionOverlap[] = [];
  const known = new Set(markdownHeadings(constitution).map((heading) => normalizeHeading(heading.text)));
  for (const heading of markdownHeadings(ruleBody)) {
    const normalized = normalizeHeading(heading.text);
    if (normalized.length >= MIN_HEADING_CHARS && known.has(normalized)) out.push({ kind: 'heading', text: heading.text });
  }
  const haystack = normalizeText(outsideFences(constitution).join('\n'));
  for (const block of paragraphs(ruleBody)) {
    if (haystack.includes(block)) out.push({ kind: 'paragraph', text: `${block.slice(0, 60)}…` });
  }
  return out;
}
