import { stringify as stringifyYaml } from 'yaml';
import { splitFrontmatter } from '../config/frontmatter.js';
import { heuristicEstimator } from '../budget/estimator.js';
import { trimChars } from '../text/linear.js';
import { InstallError, type ArchiveFile } from './archive.js';

/**
 * Finds installable skills, rules and prompts in a set of files and turns them into ACC's canonical files.
 * Pure: input is the file list, output is what would be written. The canonical frontmatter is rewritten, because
 * the registry schemas are strict and tools in the wild add their own keys (`license`, `allowed-tools`, `alwaysApply`).
 */

export type InstallContentKind = 'skill' | 'rule' | 'prompt';
export type InstallKind = InstallContentKind | 'mcp';
export type LoadMode = 'always' | 'on-demand';

export interface InstallLimits {
  maxBytes: number;
  maxFiles: number;
  maxFileBytes: number;
}

export const DEFAULT_INSTALL_LIMITS: InstallLimits = { maxBytes: 5 * 1024 * 1024, maxFiles: 500, maxFileBytes: 1024 * 1024 };

export interface CandidateFile {
  /** Path inside the item folder (skills) or the file name (`<id>.md`) for a rule or prompt. */
  path: string;
  data: Buffer;
}

export interface Candidate {
  kind: InstallContentKind;
  id: string;
  title: string;
  description: string;
  /** Where it was found in the source, for display. */
  origin: string;
  /** The canonical main file: SKILL.md, or the rule or prompt `.md`. */
  main: string;
  files: CandidateFile[];
  /** Frontmatter keys that ACC does not keep. */
  dropped: string[];
  warnings: string[];
  /** Tokens of the main file (what an agent loads). */
  tokens: number;
  /** Tokens of the other files of a skill (read on demand). */
  tokensExtra: number;
  bytes: number;
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.github', 'dist', 'build', 'test', 'tests', '__tests__']);
const SKIP_NAMES = /^(readme|changelog|license|contributing|code_of_conduct|security|agents|claude)(\.[a-z]+)?$/i;

export function toKebab(value: string): string {
  return trimChars(
    value
      .toLowerCase()
      .replace(/\.[a-z]+$/, '')
      .replace(/[^a-z0-9]+/g, '-'),
    '-'
  );
}

function isText(data: Buffer): boolean {
  if (data.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(data);
    return true;
  } catch {
    return false;
  }
}

function firstHeading(body: string): string | undefined {
  for (const line of body.split('\n')) {
    if (line.length > 1 && line[0] === '#' && (line[1] === ' ' || line[1] === '\t')) {
      const title = line.slice(2).trim();
      if (title) return title;
    }
  }
  return undefined;
}

function firstParagraph(body: string): string {
  const line = body
    .split('\n')
    .map((item) => item.trim())
    .find((item) => item && !item.startsWith('#') && !item.startsWith('```'));
  return (line ?? '').slice(0, 200);
}

function canonicalDoc(data: Record<string, unknown>, body: string): string {
  return `---\n${stringifyYaml(data, { lineWidth: 0 }).trimEnd()}\n---\n${body.replace(/^\n+/, '')}`.replace(/\r\n/g, '\n').replace(/\n*$/, '\n');
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value as string[]) : undefined;
}

interface Parsed {
  data: Record<string, unknown>;
  body: string;
}

function parseDoc(text: string, origin: string): Parsed {
  try {
    const doc = splitFrontmatter(text);
    return { data: doc.data, body: doc.body };
  } catch (error) {
    throw new InstallError('invalid', `${origin}: ${error instanceof Error ? error.message : 'the frontmatter is not valid'}`);
  }
}

function dropped(data: Record<string, unknown>, keep: string[]): string[] {
  return Object.keys(data).filter((key) => !keep.includes(key));
}

export function buildSkill(source: string, fallbackId: string, origin: string, loadMode: LoadMode): Omit<Candidate, 'files' | 'tokensExtra' | 'bytes'> {
  const { data, body } = parseDoc(source, origin);
  const warnings: string[] = [];
  const name = toKebab(typeof data.name === 'string' && data.name.trim() ? data.name : fallbackId);
  if (!name) throw new InstallError('invalid', `${origin}: the skill has no usable name.`);
  let description = typeof data.description === 'string' ? data.description.trim().replace(/\s+/g, ' ') : '';
  if (!description) {
    description = firstParagraph(body) || firstHeading(body) || '';
    warnings.push('No description in SKILL.md; the first line of the text is used.');
  }
  if (!description) throw new InstallError('invalid', `${origin}: the skill has no description.`);
  const tags = strings(data.tags);
  const front: Record<string, unknown> = { name, description, ...(tags ? { tags } : {}), ...(loadMode === 'on-demand' ? { invocation: 'manual' } : {}) };
  const main = canonicalDoc(front, body);
  return {
    kind: 'skill',
    id: name,
    title: name,
    description,
    origin,
    main,
    dropped: dropped(data, ['name', 'description', 'tags']),
    warnings,
    tokens: heuristicEstimator.estimate(main),
  };
}

export function buildRule(source: string, fallbackId: string, origin: string, loadMode: LoadMode): Omit<Candidate, 'files' | 'tokensExtra' | 'bytes'> {
  const { data, body } = parseDoc(source, origin);
  const warnings: string[] = [];
  const id = toKebab(typeof data.id === 'string' ? data.id : fallbackId);
  if (!id) throw new InstallError('invalid', `${origin}: the rule has no usable id.`);
  const description = typeof data.description === 'string' ? data.description.trim().replace(/\s+/g, ' ') : '';
  const globs =
    strings(data.globs) ??
    (typeof data.globs === 'string' && data.globs.trim()
      ? data.globs
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : undefined);
  const canonicalActivation = ['always', 'glob', 'auto', 'manual'].includes(String(data.activation)) ? String(data.activation) : undefined;
  let activation =
    canonicalActivation ??
    (data.alwaysApply === true || data.inclusion === 'always' ? 'always' : globs && globs.length > 0 ? 'glob' : description ? 'auto' : 'manual');
  if (activation === 'glob' && !(globs && globs.length > 0)) activation = description ? 'auto' : 'manual';
  if (activation === 'auto' && !description) activation = 'manual';
  if (loadMode === 'on-demand' && activation === 'always') activation = description ? 'auto' : 'manual';
  const title = (typeof data.title === 'string' && data.title.trim()) || firstHeading(body) || id;
  const front: Record<string, unknown> = {
    id,
    title,
    ...(description ? { description } : {}),
    activation,
    ...(activation === 'glob' && globs ? { globs } : {}),
    ...(strings(data.tags) ? { tags: strings(data.tags) } : {}),
  };
  const main = canonicalDoc(front, body);
  if (activation === 'manual') warnings.push('The rule has no description or globs, so it is only used when asked for by name.');
  return {
    kind: 'rule',
    id,
    title,
    description,
    origin,
    main,
    dropped: dropped(data, ['id', 'title', 'description', 'activation', 'globs', 'tags', 'alwaysApply', 'inclusion']),
    warnings,
    tokens: heuristicEstimator.estimate(main),
  };
}

export function buildPrompt(source: string, fallbackId: string, origin: string): Omit<Candidate, 'files' | 'tokensExtra' | 'bytes'> {
  const { data, body } = parseDoc(source, origin);
  const id = toKebab(typeof data.id === 'string' ? data.id : fallbackId);
  if (!id) throw new InstallError('invalid', `${origin}: the prompt has no usable id.`);
  const title = (typeof data.title === 'string' && data.title.trim()) || firstHeading(body) || id;
  const description = typeof data.description === 'string' ? data.description.trim().replace(/\s+/g, ' ') : '';
  const main = canonicalDoc({ id, title, description }, body);
  return {
    kind: 'prompt',
    id,
    title,
    description,
    origin,
    main,
    dropped: dropped(data, ['id', 'title', 'description']),
    warnings: [],
    tokens: heuristicEstimator.estimate(main),
  };
}

function guessSingleKind(text: string, name: string): InstallContentKind {
  if (/^skill\.md$/i.test(name)) return 'skill';
  let data: Record<string, unknown> = {};
  try {
    data = splitFrontmatter(text).data;
  } catch {
    return 'prompt';
  }
  if ('activation' in data || 'alwaysApply' in data || 'globs' in data || 'inclusion' in data) return 'rule';
  if (typeof data.name === 'string' && typeof data.description === 'string') return 'skill';
  return 'prompt';
}

function enforce(candidate: Omit<Candidate, 'tokensExtra' | 'bytes'> & { files: CandidateFile[] }, limits: InstallLimits): Candidate {
  if (candidate.files.length > limits.maxFiles) throw new InstallError('too-many-files', `${candidate.origin} has more than ${limits.maxFiles} files.`);
  let bytes = 0;
  let extra = 0;
  for (const file of candidate.files) {
    if (file.data.length > limits.maxFileBytes)
      throw new InstallError('too-large', `${candidate.origin}/${file.path} is larger than ${Math.round(limits.maxFileBytes / 1024)} KB.`);
    bytes += file.data.length;
    if (file.path !== 'SKILL.md' && candidate.kind === 'skill') extra += heuristicEstimator.estimate(file.data.toString('utf8'));
  }
  if (bytes > limits.maxBytes) throw new InstallError('too-large', `${candidate.origin} is larger than ${Math.round(limits.maxBytes / 1024 / 1024)} MB.`);
  return { ...candidate, tokensExtra: extra, bytes };
}

export interface DiscoverOptions {
  /** Look only under this folder of the source. */
  subpath?: string;
  loadMode?: LoadMode;
  limits?: InstallLimits;
}

export interface Discovery {
  candidates: Candidate[];
  /** Files that were left out and why (binary files in a skill, for example). */
  notes: string[];
}

/** Finds skills (folders with SKILL.md), rules and prompts. A single loose file is classified by its frontmatter. */
export function discover(input: ArchiveFile[], options: DiscoverOptions = {}): Discovery {
  const loadMode = options.loadMode ?? 'always';
  const limits = options.limits ?? DEFAULT_INSTALL_LIMITS;
  const prefix = options.subpath ? `${trimChars(options.subpath, '/')}/` : '';
  const files = input.filter((file) => (prefix ? file.path.startsWith(prefix) || file.path === prefix.slice(0, -1) : true));
  const notes: string[] = [];
  const candidates: Candidate[] = [];
  const claimed = new Set<string>();

  const single = files.length === 1 && !files[0]!.path.includes('/') ? files[0]! : null;
  if (single && /\.(md|mdc|markdown)$/i.test(single.path)) {
    if (!isText(single.data)) throw new InstallError('not-text', `${single.path} is not a text file.`);
    const text = single.data.toString('utf8');
    const kind = guessSingleKind(text, single.path);
    const fallback = toKebab(single.path.replace(/^skill\.md$/i, 'skill')) || 'item';
    const origin = single.path;
    const built =
      kind === 'skill'
        ? buildSkill(text, fallback, origin, loadMode)
        : kind === 'rule'
          ? buildRule(text, fallback, origin, loadMode)
          : buildPrompt(text, fallback, origin);
    const name = kind === 'skill' ? 'SKILL.md' : `${built.id}.md`;
    candidates.push(enforce({ ...built, files: [{ path: name, data: Buffer.from(built.main) }] }, limits));
    return { candidates, notes };
  }

  const skillDirs = files
    .filter((file) => /(^|\/)skill\.md$/i.test(file.path))
    .map((file) => file.path.replace(/(^|\/)skill\.md$/i, '').replace(/\/$/, ''))
    .filter((dir) => !dir.split('/').some((part) => SKIP_DIRS.has(part)))
    .sort((a, b) => a.length - b.length);
  const roots: string[] = [];
  for (const dir of skillDirs) if (!roots.some((root) => root === '' || dir === root || dir.startsWith(`${root}/`))) roots.push(dir);

  for (const dir of roots) {
    const under = (file: ArchiveFile): boolean => (dir === '' ? true : file.path.startsWith(`${dir}/`));
    const members = files.filter(under);
    const mainFile = members.find((file) => /^skill\.md$/i.test(file.path.slice(dir ? dir.length + 1 : 0)));
    if (!mainFile) continue;
    if (!isText(mainFile.data)) throw new InstallError('not-text', `${mainFile.path} is not a text file.`);
    const folderName = dir.split('/').pop() || options.subpath?.split('/').pop() || 'skill';
    const origin = dir || '(root)';
    const built = buildSkill(mainFile.data.toString('utf8'), toKebab(folderName), origin, loadMode);
    const list: CandidateFile[] = [{ path: 'SKILL.md', data: Buffer.from(built.main) }];
    for (const file of members) {
      if (file === mainFile) continue;
      const relative = dir === '' ? file.path : file.path.slice(dir.length + 1);
      if (relative.split('/').some((part) => SKIP_DIRS.has(part) && part !== 'test')) continue;
      if (!isText(file.data)) {
        notes.push(`${origin}/${relative}: not a text file, left out.`);
        continue;
      }
      list.push({ path: relative, data: file.data });
    }
    for (const file of members) claimed.add(file.path);
    candidates.push(enforce({ ...built, files: list }, limits));
  }

  for (const file of files) {
    if (claimed.has(file.path) || !/\.(md|mdc)$/i.test(file.path)) continue;
    const parts = file.path.split('/');
    const base = parts[parts.length - 1] ?? file.path;
    if (parts.some((part) => SKIP_DIRS.has(part) && !['test', 'tests'].includes(part)) || SKIP_NAMES.test(base)) continue;
    const dirs = parts.slice(0, -1).map((part) => part.toLowerCase());
    const inRules = dirs.includes('rules') || dirs.includes('steering');
    const inPrompts = dirs.includes('prompts');
    if (!inRules && !inPrompts) continue;
    if (!isText(file.data)) {
      notes.push(`${file.path}: not a text file, left out.`);
      continue;
    }
    const text = file.data.toString('utf8');
    const fallback = toKebab(base);
    if (!fallback) continue;
    const built = inPrompts && !inRules ? buildPrompt(text, fallback, file.path) : buildRule(text, fallback, file.path, loadMode);
    candidates.push(enforce({ ...built, files: [{ path: `${built.id}.md`, data: Buffer.from(built.main) }] }, limits));
  }

  const seen = new Set<string>();
  const unique = candidates.filter((candidate) => {
    const key = `${candidate.kind}:${candidate.id}`;
    if (seen.has(key)) {
      notes.push(`${candidate.origin}: another ${candidate.kind} is already called "${candidate.id}"; this one is left out.`);
      return false;
    }
    seen.add(key);
    return true;
  });
  return { candidates: unique.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id)), notes };
}

/** Rewrites a candidate's main file with a new id and/or load mode. The other files are kept as they are. */
export function reshape(candidate: Candidate, options: { id?: string; loadMode?: LoadMode }): Candidate {
  const id = options.id ?? candidate.id;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new InstallError('invalid', `"${id}" is not a valid name: use lowercase letters, digits and dashes.`);
  const { data, body } = parseDoc(candidate.main, candidate.origin);
  const keyed = { ...data, [candidate.kind === 'skill' ? 'name' : 'id']: id };
  const text = canonicalDoc(keyed, body);
  const loadMode = options.loadMode ?? 'always';
  const built =
    candidate.kind === 'skill'
      ? buildSkill(text, id, candidate.origin, loadMode)
      : candidate.kind === 'rule'
        ? buildRule(text, id, candidate.origin, loadMode)
        : buildPrompt(text, id, candidate.origin);
  const mainName = candidate.kind === 'skill' ? 'SKILL.md' : `${id}.md`;
  const others = candidate.kind === 'skill' ? candidate.files.filter((file) => file.path !== 'SKILL.md') : [];
  return {
    ...candidate,
    ...built,
    warnings: candidate.warnings,
    dropped: candidate.dropped,
    files: [{ path: mainName, data: Buffer.from(built.main) }, ...others],
    bytes: candidate.bytes - (candidate.files[0]?.data.length ?? 0) + Buffer.byteLength(built.main),
  };
}
