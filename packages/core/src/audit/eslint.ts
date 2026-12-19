import type { RepoFacts } from '../registry/scan.js';
import { execBin, hasScript, runScript } from './facts.js';
import type { Enforcement, Suggestion, Verdict } from './types.js';

/*
 * ESLint checks of the catalog (docs/design/rules-audit.md §3.3): is a rule listed in the repo's config, and if not, the
 * exact lines to add. A flat config (`eslint.config.*`) is code and is not run (§1.3), so a rule that is not listed in a
 * JSON config but sits behind a flat config gives `partly` with the basis "flat config not read".
 */

export const FLAT_CONFIG_NOT_READ = 'flat config not read';

export interface EslintRuleSetting {
  name: string;
  /** JSON text of the setting, for example `"error"` or `["error", { "patterns": [] }]`. */
  value: string;
}

export interface EslintCheck {
  /** Rule names that count as "the check exists" (any of them). */
  names: string[];
  /** What to add when none of them is listed. */
  add: EslintRuleSetting[];
  title: string;
  /** Packages the rule needs that RepoFacts does not list. */
  needs?: string[];
}

export interface CheckOutcome {
  reference?: Enforcement;
  verdict: Verdict;
  suggestions: Suggestion[];
  basis: string[];
  confidence: number;
}

type ConfigStyle = 'json' | 'flat' | 'object';

function configOf(facts: RepoFacts | null): { file: string; style: ConfigStyle } {
  const files = facts?.eslint.files ?? [];
  const flat = files.find((name) => name.startsWith('eslint.config.'));
  if (flat) return { file: flat, style: 'flat' };
  if (files.includes('package.json#eslintConfig')) return { file: 'package.json', style: 'json' };
  const rc = files.find((name) => name.startsWith('.eslintrc'));
  if (rc) return { file: rc, style: rc === '.eslintrc' || rc === '.eslintrc.json' ? 'json' : 'object' };
  return { file: 'eslint.config.mjs', style: 'flat' };
}

function snippetOf(add: EslintRuleSetting[], style: ConfigStyle): string {
  if (style === 'json') {
    const lines = add.map((item) => `    ${JSON.stringify(item.name)}: ${item.value}`);
    return `  "rules": {\n${lines.join(',\n')}\n  }`;
  }
  const lines = add.map((item) => `    ${JSON.stringify(item.name)}: ${item.value},`);
  return style === 'flat' ? `{\n  rules: {\n${lines.join('\n')}\n  },\n},` : `rules: {\n${lines.join('\n')}\n},`;
}

function suggestionOf(check: EslintCheck, facts: RepoFacts | null): Suggestion {
  const { file, style } = configOf(facts);
  const verify = facts && hasScript(facts, 'lint') ? runScript(facts, 'lint') : execBin(facts, 'eslint .');
  const eslintMissing = facts !== null && facts.eslint.files.length === 0;
  const needs = [...(eslintMissing ? ['eslint'] : []), ...(check.needs ?? [])];
  return {
    kind: 'lint',
    title: check.title,
    file,
    snippet: snippetOf(check.add, style),
    verify,
    ...(needs.length > 0 ? { needs } : {}),
  };
}

/** Is the ESLint check of one catalog entry in place? Without facts the check is only a suggestion. */
export function eslintOutcome(check: EslintCheck, facts: RepoFacts | null): CheckOutcome {
  const suggestion = suggestionOf(check, facts);
  if (facts === null) return { verdict: 'enforceable', suggestions: [suggestion], basis: [], confidence: 0.6 };
  const listed = facts.eslint.options.rules;
  if (Array.isArray(listed)) {
    const found = check.names.find((name) => (listed as unknown[]).includes(name));
    if (found)
      return { verdict: 'enforced', reference: { kind: 'lint', ref: found }, suggestions: [], basis: [`eslint.options.rules: ${found}`], confidence: 0.9 };
    return { verdict: 'enforceable', suggestions: [suggestion], basis: ['eslint.options.rules: not listed'], confidence: 0.7 };
  }
  if (facts.eslint.files.length > 0) {
    return { verdict: 'partly', suggestions: [suggestion], basis: [`eslint.files: ${facts.eslint.files.join(', ')}`, FLAT_CONFIG_NOT_READ], confidence: 0.4 };
  }
  return { verdict: 'enforceable', suggestions: [suggestion], basis: ['eslint.files: none'], confidence: 0.7 };
}
