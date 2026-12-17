import { formatModelLabel } from './model-label';

/**
 * The composer shows two pickers: the model, and how hard it thinks (the effort). Agents list one id per pair, in three spellings:
 * Cursor puts the effort in its bracket settings (`gpt-5[effort=high,fast=false]`), codex-acp after a slash (`gpt-5.5/high`), and
 * some lists end the id with it (`o3-mini-high`). This file groups such ids into one model with its effort levels, and turns a
 * pick of model and effort back into the exact id the agent listed.
 */

/** Effort levels in the order the picker lists them. */
export const EFFORT_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

const LEVELS = new Set<string>(EFFORT_LEVELS);
const EFFORT_KEYS = new Set(['effort', 'reasoning_effort', 'reasoning-effort', 'reasoning', 'thinking_level']);
const LABEL: Record<string, string> = { xhigh: 'Extra high' };

export interface ModelVariant {
  /** The exact id the agent listed: the value the form sends. */
  id: string;
  /** `low`, `medium`, `high`...; null for the id with no effort of its own (the agent decides: "Auto"). */
  effort: string | null;
}

export interface ModelFamily {
  /** The id without its effort, the same for every variant. */
  key: string;
  /** A readable name: `GPT-5.5`, `Claude Opus 5.5`. */
  name: string;
  /** Other settings from Cursor's brackets (`300k`, `fast`), shown as small tags. */
  tags: string[];
  /** One entry per effort level, Auto first, then from low to high. */
  variants: ModelVariant[];
}

export interface ModelInput {
  id: string;
  /** The name the agent gave, used when the id has no effort variants. */
  name?: string;
}

interface Split {
  base: string;
  effort: string | null;
  /** True when the effort was only a trailing `-high`: it counts only when another id shares the base. */
  weak: boolean;
}

/** The effort an id names and the id without it. */
export function splitEffort(id: string): Split {
  const trimmed = id.trim();
  const bracket = /^([^[\]]+)\[([^\]]*)\]$/.exec(trimmed);
  if (bracket) {
    const name = bracket[1]!.trim();
    const pairs = (bracket[2] ?? '').split(',').filter((pair) => pair.trim());
    let effort: string | null = null;
    const rest: string[] = [];
    for (const pair of pairs) {
      const [rawKey, ...value] = pair.split('=');
      const key = (rawKey ?? '').trim().toLowerCase();
      const level = value.join('=').trim().toLowerCase();
      if (EFFORT_KEYS.has(key) && level) effort = level;
      else rest.push(pair.trim());
    }
    if (effort === null) return { base: trimmed, effort: null, weak: false };
    return { base: rest.length > 0 ? `${name}[${rest.join(',')}]` : name, effort, weak: false };
  }
  const slash = /^(.+)\/([a-z]+)$/i.exec(trimmed);
  if (slash && LEVELS.has(slash[2]!.toLowerCase())) return { base: slash[1]!, effort: slash[2]!.toLowerCase(), weak: false };
  const dash = /^(.+)-([a-z]+)$/i.exec(trimmed);
  if (dash && LEVELS.has(dash[2]!.toLowerCase())) return { base: dash[1]!, effort: dash[2]!.toLowerCase(), weak: true };
  return { base: trimmed, effort: null, weak: false };
}

function rank(effort: string | null): number {
  if (effort === null) return -1;
  const i = (EFFORT_LEVELS as readonly string[]).indexOf(effort);
  return i === -1 ? EFFORT_LEVELS.length : i;
}

/** The ids grouped by model, in the order the agent listed them. Ids with nothing to group stay a model of their own. */
export function groupModels(models: readonly (string | ModelInput)[]): ModelFamily[] {
  const inputs = models.map((m) => (typeof m === 'string' ? { id: m } : m)).filter((m) => m.id.trim());
  const splits = inputs.map((m) => ({ input: m, split: splitEffort(m.id) }));
  const bases = new Map<string, number>();
  // How many ids share each base: the bare `o3-mini` and `o3-mini-high` both count for `o3-mini`.
  for (const { split } of splits) bases.set(split.base, (bases.get(split.base) ?? 0) + 1);
  const families = new Map<string, ModelFamily & { names: (string | undefined)[] }>();
  for (const { input, split } of splits) {
    const id = input.id.trim();
    // A trailing `-high` with no sibling is part of the name (`claude-high` alone is one model).
    const grouped = split.effort !== null && (!split.weak || (bases.get(split.base) ?? 0) > 1);
    const key = grouped ? split.base : id;
    const effort = grouped ? split.effort : null;
    let family = families.get(key);
    if (!family) {
      const label = formatModelLabel(key);
      family = { key, name: label.name, tags: label.tags, variants: [], names: [] };
      families.set(key, family);
    }
    if (!family.variants.some((v) => v.effort === effort)) {
      family.variants.push({ id, effort });
      family.names.push(input.name);
    }
  }
  return [...families.values()].map(({ names, ...family }) => {
    const variants = [...family.variants].sort((a, b) => rank(a.effort) - rank(b.effort));
    // A model with one id keeps the name the agent gave it (`Default (recommended)`), when it gave one.
    const given = variants.length === 1 && variants[0]!.effort === null ? names[0]?.trim() : undefined;
    return { ...family, name: given || family.name, variants };
  });
}

/** The model an id belongs to. */
export function familyOf(families: readonly ModelFamily[], id: string): ModelFamily | null {
  return families.find((f) => f.variants.some((v) => v.id === id)) ?? null;
}

/** The variant an id is within its model. */
export function effortOf(families: readonly ModelFamily[], id: string): string | null {
  return familyOf(families, id)?.variants.find((v) => v.id === id)?.effort ?? null;
}

/**
 * The id to send for a model at an effort. Another model keeps the effort that was chosen when it has it; otherwise the agent's
 * own default (Auto), then Medium, then the first level the model lists.
 */
export function pickVariant(family: ModelFamily, effort: string | null): string {
  const exact = family.variants.find((v) => v.effort === effort);
  if (exact) return exact.id;
  const fallback = family.variants.find((v) => v.effort === null) ?? family.variants.find((v) => v.effort === 'medium') ?? family.variants[0];
  return fallback?.id ?? family.key;
}

/** `high` → `High`, `xhigh` → `Extra high`, no effort → `Auto`. */
export function effortLabel(effort: string | null): string {
  if (effort === null) return 'Auto';
  return LABEL[effort] ?? effort.charAt(0).toUpperCase() + effort.slice(1);
}
