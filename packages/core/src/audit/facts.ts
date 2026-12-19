import { createHash } from 'node:crypto';
import type { RepoFacts } from '../registry/scan.js';

/*
 * Small readers over RepoFacts for the audit catalog. Everything here is a pure function of the facts: the audit never
 * reads the repo itself (docs/design/rules-audit.md §1.3).
 */

/** Hash of the facts a verdict was computed from (`rule_audit_findings.facts_hash`). `null` (no repo) has its own hash. */
export function factsHash(facts: RepoFacts | null): string {
  return createHash('sha256').update(stableJson(facts), 'utf8').digest('hex').slice(0, 16);
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
}

/** `pnpm` from `pnpm@10.1.0`, or the bare name `detectPackageManager` found from a lockfile. Null when unknown. */
export function packageManagerName(facts: RepoFacts | null): string | null {
  const raw = facts?.packageManager;
  if (!raw) return null;
  return raw.split('@')[0]?.trim() || null;
}

/** Scripts of the root package and of every workspace package: `name` is a script of any of them. */
export function hasScript(facts: RepoFacts, name: string): boolean {
  return [facts.root, ...facts.packages].some((item) => item !== null && Object.prototype.hasOwnProperty.call(item.scripts, name));
}

/** Tooling labels (`eslint`, `commitlint`, `vitest`, ...) of the root package and of every workspace package. */
export function hasTooling(facts: RepoFacts, label: string): boolean {
  return [facts.root, ...facts.packages].some((item) => item !== null && item.tooling.includes(label));
}

/** The command that runs a package script with the repo's package manager, for example `pnpm lint` or `npm run lint`. */
export function runScript(facts: RepoFacts | null, script: string): string {
  switch (packageManagerName(facts)) {
    case 'pnpm':
    case 'yarn':
      return `${packageManagerName(facts)} ${script}`;
    case 'bun':
      return `bun run ${script}`;
    default:
      return `npm run ${script}`;
  }
}

/** The command that runs a binary of the repo's dependencies, for example `pnpm exec eslint .`. */
export function execBin(facts: RepoFacts | null, command: string): string {
  switch (packageManagerName(facts)) {
    case 'pnpm':
      return `pnpm exec ${command}`;
    case 'yarn':
      return `yarn ${command}`;
    case 'bun':
      return `bunx ${command}`;
    default:
      return `npx ${command}`;
  }
}
