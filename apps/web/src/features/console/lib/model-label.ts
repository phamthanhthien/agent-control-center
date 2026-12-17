/**
 * A model id as the picker shows it. Cursor's ACP ids carry their settings in brackets (`grok-4.7[context=256k,fast=true]`,
 * `default[]`): the picker shows a readable name and the settings as small tags, and still sends the exact id.
 */
export interface ModelLabel {
  /** The id as the agent gave it: the value the form sends. */
  id: string;
  /** A readable name: `Claude Opus 5.5`, `GPT-6.2 Sol`, `Default`. */
  name: string;
  /** Short tags for the settings in brackets that matter to a person: `256k`, `high`, `thinking`, `fast`. */
  tags: string[];
}

const UPPER = new Set(['gpt', 'glm', 'gpt-oss']);
const KNOWN: Record<string, string> = { default: 'Default', auto: 'Auto' };

/** `claude-opus-4-8` → `Claude Opus 4.8`, `gpt-6.2-sol` → `GPT-6.2 Sol`, `gemini-3.8-flash` → `Gemini 3.8 Flash`. */
export function humanizeModelName(base: string): string {
  const trimmed = base.trim();
  if (!trimmed) return trimmed;
  const known = KNOWN[trimmed.toLowerCase()];
  if (known) return known;
  const parts = trimmed.split(/[-_\s]+/).filter(Boolean);
  const words: string[] = [];
  for (const part of parts) {
    const prev = words[words.length - 1];
    // A run of plain numbers is one version: `4-8` reads as `4.8`.
    if (/^\d+$/.test(part) && prev !== undefined && /^\d+(\.\d+)*$/.test(prev)) {
      words[words.length - 1] = `${prev}.${part}`;
      continue;
    }
    words.push(part);
  }
  const out: string[] = [];
  for (const word of words) {
    const lower = word.toLowerCase();
    const prev = out[out.length - 1];
    // `GPT` joins the version that follows it: `GPT-6.2`, as the vendors write it.
    if (prev && UPPER.has(prev.toLowerCase()) && /^\d/.test(word)) {
      out[out.length - 1] = `${prev}-${word}`;
      continue;
    }
    if (UPPER.has(lower)) out.push(lower.toUpperCase());
    else if (/^\d/.test(word)) out.push(word);
    else out.push(word.charAt(0).toUpperCase() + word.slice(1));
  }
  return out.join(' ');
}

const TRUE = new Set(['true', 'on', 'yes', '1']);

/** The tags of one bracket list. Settings that are off (`fast=false`, `thinking=false`) are left out. */
function tagsOf(inner: string): string[] {
  const tags: string[] = [];
  for (const pair of inner.split(',')) {
    const [rawKey, ...rest] = pair.split('=');
    const key = (rawKey ?? '').trim().toLowerCase();
    const value = rest.join('=').trim();
    if (!key) continue;
    if (!value) {
      tags.push(key);
      continue;
    }
    const lower = value.toLowerCase();
    if (lower === 'false' || lower === 'off' || lower === 'no' || lower === '0') continue;
    if (TRUE.has(lower)) tags.push(key);
    else if (key === 'context') tags.push(value);
    else tags.push(value);
  }
  return [...new Set(tags)];
}

export function formatModelLabel(id: string): ModelLabel {
  const match = /^([^[\]]+)\[([^\]]*)\]$/.exec(id.trim());
  if (!match) return { id, name: humanizeModelName(id) || id, tags: [] };
  const base = match[1]!.trim();
  return { id, name: humanizeModelName(base) || base, tags: tagsOf(match[2] ?? '') };
}
