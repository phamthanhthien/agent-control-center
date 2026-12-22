import type { RepoFacts } from '../registry/scan.js';
import { eslintOutcome, type CheckOutcome } from './eslint.js';
import { execBin, hasScript, hasTooling, packageManagerName, runScript } from './facts.js';
import type { Enforcement, Suggestion, Verdict } from './types.js';

/*
 * The catalog (docs/design/rules-audit.md §3.3): known kinds of rule statements, how to recognize them in English and
 * Vietnamese, how to tell from RepoFacts that the repo already checks them, and what to suggest when it does not.
 * An entry is data plus two small functions. Adding one does not touch the engine in `audit.ts`.
 */

export interface CatalogContext {
  facts: RepoFacts | null;
  /** The statement as written. */
  text: string;
  /** The statement for matching: see `foldText`. */
  norm: string;
}

export interface CatalogEntry {
  id: string;
  /** Does the folded statement say what this entry knows about? */
  matches(norm: string): boolean;
  check(context: CatalogContext): CheckOutcome;
}

/** Lowercase, accents folded (`xuống dòng` is `xuong dong`), markdown emphasis and code ticks removed, spaces collapsed. */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[`*“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const test = (pattern: RegExp) => (norm: string) => pattern.test(norm);

/** Text of the backticked words of a statement that look like paths or packages (`src/features`, `@acc/db`). */
function quotedPaths(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/`([^`\s]{2,80})`/g)) {
    const word = match[1]!;
    if (/[/@]/.test(word) && !found.includes(word)) found.push(word);
  }
  return found;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 3).trimEnd()}...` : text;
}

/* ------------------------------------------------------------------ line endings */

const HASH_CLAUSE = /\b(hash|hashes|hashed|hashing|checksum|bam)\b/;

function hashTestSuggestion(facts: RepoFacts | null): Suggestion {
  const jestOnly = facts !== null && hasTooling(facts, 'jest') && !hasTooling(facts, 'vitest');
  const header = jestOnly ? '' : "import { expect, it } from 'vitest';\n";
  return {
    kind: 'test',
    title: 'Unit test: CRLF and LF text hash the same',
    file: 'src/hash.test.ts',
    snippet: `${header}import { contentHash } from './hash'; // your own hashing function\n\nit('hashes CRLF text like LF text', () => {\n  expect(contentHash('a\\r\\nb\\r\\n')).toBe(contentHash('a\\nb\\n'));\n});`,
    verify: facts && hasScript(facts, 'test') ? runScript(facts, 'test') : execBin(facts, 'vitest run'),
  };
}

const gitattributesSuggestion: Suggestion = {
  kind: 'git',
  title: '.gitattributes: eol=lf',
  file: '.gitattributes',
  snippet: '* text=auto eol=lf',
  verify: 'git ls-files --eol',
};

const prettierSuggestion: Suggestion = {
  kind: 'format',
  title: 'Prettier: endOfLine "lf"',
  file: '.prettierrc.json',
  snippet: '{ "endOfLine": "lf" }',
  verify: 'npx prettier --check .',
};

export function lineEndings({ facts, norm }: CatalogContext): CheckOutcome {
  const hashClause = HASH_CLAUSE.test(norm);
  const extra = hashClause ? [hashTestSuggestion(facts)] : [];
  if (facts === null) return { verdict: 'enforceable', suggestions: [gitattributesSuggestion, prettierSuggestion, ...extra], basis: [], confidence: 0.6 };
  const endOfLine = facts.prettier.options.endOfLine;
  const prettierUsed = facts.prettier.files.length > 0 || hasTooling(facts, 'prettier');
  const wrongPrettier = typeof endOfLine === 'string' && (endOfLine === 'crlf' || endOfLine === 'cr');
  const wrongGit = facts.gitattributes.find((line) => /\beol=(crlf|cr)\b/.test(line));
  if (wrongPrettier || wrongGit) {
    const basis = [...(wrongPrettier ? [`prettier.options.endOfLine: ${String(endOfLine)}`] : []), ...(wrongGit ? [`gitattributes: ${wrongGit}`] : [])];
    return {
      verdict: 'conflict',
      suggestions: [...(wrongPrettier ? [prettierSuggestion] : []), ...(wrongGit ? [gitattributesSuggestion] : [])],
      basis,
      confidence: 0.9,
    };
  }
  const gitLine = facts.gitattributes.find((line) => /^\*\s/.test(`${line} `) && /\beol=lf\b/.test(line));
  const basis = gitLine ? [`gitattributes: ${gitLine}`] : ['gitattributes: no eol=lf for *'];
  if (prettierUsed && (endOfLine === undefined || endOfLine === 'lf')) basis.push(`prettier.options.endOfLine: ${endOfLine === 'lf' ? 'lf' : 'default (lf)'}`);
  if (gitLine) {
    if (!hashClause) return { verdict: 'enforced', reference: { kind: 'git', ref: 'eol=lf' }, suggestions: [], basis, confidence: 0.9 };
    return { verdict: 'partly', suggestions: extra, basis: [...basis, 'the hashing half of the statement has no check'], confidence: 0.8 };
  }
  return {
    verdict: 'enforceable',
    suggestions: [gitattributesSuggestion, ...(prettierUsed && endOfLine !== 'lf' ? [prettierSuggestion] : []), ...extra],
    basis,
    confidence: 0.7,
  };
}

/* ------------------------------------------------------------------ TypeScript */

export function strictMode({ facts }: CatalogContext): CheckOutcome {
  const suggest = (file: string): Suggestion => ({
    kind: 'types',
    title: 'tsconfig: compilerOptions.strict',
    file,
    snippet: '"compilerOptions": {\n  "strict": true\n}',
    verify: facts && hasScript(facts, 'typecheck') ? runScript(facts, 'typecheck') : execBin(facts, 'tsc --noEmit'),
  });
  if (facts === null) return { verdict: 'enforceable', suggestions: [suggest('tsconfig.json')], basis: [], confidence: 0.6 };
  if (facts.tsconfigs.length === 0) return { verdict: 'enforceable', suggestions: [suggest('tsconfig.json')], basis: ['tsconfigs: none'], confidence: 0.6 };
  const off = facts.tsconfigs.filter((item) => item.strict === false);
  // A tsconfig that sets nothing but extends another one gets its strictness from there (the chain is not read).
  const missing = facts.tsconfigs.filter((item) => item.strict === null && item.extends === null);
  const on = facts.tsconfigs.filter((item) => item.strict === true);
  if (off.length > 0)
    return {
      verdict: 'conflict',
      suggestions: off.map((item) => suggest(item.file)),
      basis: off.map((item) => `tsconfigs: ${item.file} has strict false`),
      confidence: 0.9,
    };
  if (missing.length === 0 && on.length > 0)
    return {
      verdict: 'enforced',
      reference: { kind: 'types', ref: 'compilerOptions.strict' },
      suggestions: [],
      basis: on.map((item) => `tsconfigs: ${item.file} has strict true`),
      confidence: 0.9,
    };
  const basis = missing.map((item) => `tsconfigs: ${item.file} sets no strict`);
  if (on.length > 0) return { verdict: 'partly', suggestions: missing.map((item) => suggest(item.file)), basis, confidence: 0.8 };
  return { verdict: 'enforceable', suggestions: missing.map((item) => suggest(item.file)), basis, confidence: 0.7 };
}

/* ------------------------------------------------------------------ package manager */

const MANAGERS = ['pnpm', 'yarn', 'npm', 'bun'] as const;

/** The manager the statement asks for (null when it only forbids others) and the ones it forbids. */
function managersOf(norm: string): { chosen: string | null; forbidden: string[] } {
  const forbidden = MANAGERS.filter((name) => new RegExp(`\\b(?:never|not|no|don't|khong)\\b[^.,;]*\\b${name}\\b`).test(norm));
  const positive = /\b(?:use|uses|using|always use|only use|prefer|dung|su dung)\s+(pnpm|yarn|npm|bun)\b/.exec(norm)?.[1];
  const named = MANAGERS.filter((name) => new RegExp(`\\b${name}\\b`).test(norm) && !forbidden.includes(name));
  const chosen = positive && !forbidden.includes(positive as (typeof MANAGERS)[number]) ? positive : named.length === 1 ? named[0]! : null;
  return { chosen, forbidden: [...forbidden] };
}

function packageManagerEntry({ facts, norm }: CatalogContext): CheckOutcome {
  const { chosen, forbidden } = managersOf(norm);
  const wanted = chosen ?? packageManagerName(facts) ?? '<manager>';
  const suggestions: Suggestion[] = [
    {
      kind: 'ci',
      title: `package.json: packageManager ${wanted}`,
      file: 'package.json',
      snippet: `"packageManager": "${wanted}@<version>"`,
      verify: 'corepack enable && corepack use ' + wanted,
    },
    {
      kind: 'hook',
      title: `preinstall: only-allow ${wanted}`,
      file: 'package.json',
      snippet: `"scripts": {\n  "preinstall": "npx only-allow ${wanted}"\n}`,
      verify: `npm install`,
      needs: ['only-allow'],
    },
  ];
  if (facts === null) return { verdict: 'enforceable', suggestions, basis: [], confidence: 0.6 };
  const field = facts.packageManager;
  if (field && field.includes('@')) {
    const actual = packageManagerName(facts);
    if ((chosen !== null && actual !== chosen) || (actual !== null && forbidden.includes(actual)))
      return { verdict: 'conflict', suggestions: [suggestions[0]!], basis: [`packageManager: ${field}`], confidence: 0.9 };
    return {
      verdict: 'enforced',
      reference: { kind: 'ci', ref: 'packageManager=' + actual },
      suggestions: [],
      basis: [`packageManager: ${field}`],
      confidence: 0.9,
    };
  }
  return {
    verdict: 'enforceable',
    suggestions,
    basis: [field ? `packageManager: ${field} (guessed from a lockfile, not set in package.json)` : 'packageManager: not set'],
    confidence: 0.7,
  };
}

/* ------------------------------------------------------------------ the rest */

function conventionalCommits({ facts }: CatalogContext): CheckOutcome {
  const config: Suggestion = {
    kind: 'hook',
    title: 'commitlint: config-conventional',
    file: 'commitlint.config.mjs',
    snippet: "export default { extends: ['@commitlint/config-conventional'] };",
    verify: execBin(facts, 'commitlint --from HEAD~1'),
    needs: ['@commitlint/cli', '@commitlint/config-conventional'],
  };
  const hook: Suggestion = {
    kind: 'git',
    title: 'commit-msg hook runs commitlint',
    file: '.husky/commit-msg',
    snippet: 'npx --no -- commitlint --edit "$1"',
    needs: ['husky'],
  };
  if (facts === null) return { verdict: 'enforceable', suggestions: [config, hook], basis: [], confidence: 0.6 };
  if (hasTooling(facts, 'commitlint'))
    return { verdict: 'enforced', reference: { kind: 'hook', ref: 'commitlint' }, suggestions: [], basis: ['tooling: commitlint'], confidence: 0.9 };
  return { verdict: 'enforceable', suggestions: [config, hook], basis: ['tooling: no commitlint'], confidence: 0.7 };
}

function noVerify(): CheckOutcome {
  // A local hook is what `--no-verify` skips, so facts cannot prove this one; only a guard or a server-side check can.
  return {
    verdict: 'enforceable',
    suggestions: [
      {
        kind: 'acc-guard',
        title: 'ACC guard: refuse `git commit --no-verify` and `git add -A` (proposal, no guard for it exists yet)',
        file: 'guard.json',
        snippet: '# proposal only: deny shell commands that match\n#   git commit --no-verify\n#   git add -A',
      },
    ],
    basis: ['catalog: a local hook cannot stop --no-verify'],
    confidence: 0.5,
  };
}

function testsRequired({ facts }: CatalogContext): CheckOutcome {
  const ci: Suggestion = {
    kind: 'ci',
    title: 'CI step: fail when src changes without a test change',
    file: '.github/workflows/require-tests.yml',
    snippet: [
      '- name: Require a test with source changes',
      '  run: |',
      '    changed=$(git diff --name-only origin/${{ github.base_ref }}...HEAD)',
      '    if echo "$changed" | grep -q "^src/" && ! echo "$changed" | grep -Eq "\\.(test|spec)\\."; then',
      '      echo "src changed without a test"; exit 1',
      '    fi',
    ].join('\n'),
    verify: 'git push (open a pull request that changes src only)',
  };
  if (facts === null) return { verdict: 'enforceable', suggestions: [ci], basis: [], confidence: 0.6 };
  // A test script runs tests; nothing in the facts says a change must come with one, so this is only `partly`.
  if (hasScript(facts, 'test'))
    return { verdict: 'partly', suggestions: [ci], basis: ['scripts: test exists', 'nothing requires a test per change'], confidence: 0.6 };
  return { verdict: 'enforceable', suggestions: [ci], basis: ['scripts: no test script'], confidence: 0.7 };
}

function commentLanguage(): CheckOutcome {
  return { verdict: 'prose', suggestions: [], basis: ['catalog: a lint plugin cannot judge the language of a comment reliably'], confidence: 0.8 };
}

export const CATALOG: readonly CatalogEntry[] = [
  {
    id: 'lf-line-endings',
    matches: test(/\bline endings?\b|\bnewlines?\b|\blf\b|\bcrlf\b|\bxuong dong\b/),
    check: lineEndings,
  },
  {
    id: 'no-explicit-any',
    matches: test(
      /\b(?:no|avoid|never use|never|(?:do not|don't|must not) use|khong (?:duoc )?(?:dung|su dung)|tranh)\s+(?:the\s+)?any(?:\s+types?|\s+in\s+(?:typescript|ts|the code|code))?\s*(?:[.,;:)]|$)|\bexplicit any\b|\bany type\b/
    ),
    check: ({ facts }) =>
      eslintOutcome(
        {
          names: ['@typescript-eslint/no-explicit-any'],
          add: [{ name: '@typescript-eslint/no-explicit-any', value: '"error"' }],
          title: '@typescript-eslint/no-explicit-any: error',
          needs: ['typescript-eslint'],
        },
        facts
      ),
  },
  {
    id: 'ts-strict',
    matches: test(/\bstrict(?:null ?checks)?\s+(?:mode|null|typescript|type ?checking|true)\b|\bstrictnullchecks\b|\btypescript strict\b|\bche do strict\b/),
    check: strictMode,
  },
  {
    id: 'no-console',
    matches: test(/\bconsole\.(?:log|warn|error|debug|info)\b|\bno console\b|\bkhong (?:duoc )?(?:dung |de )?console\b/),
    check: ({ facts }) => eslintOutcome({ names: ['no-console'], add: [{ name: 'no-console', value: '"error"' }], title: 'no-console: error' }, facts),
  },
  {
    id: 'restricted-imports',
    matches: test(
      /\b(?:do not|don't|never|must not)\s+import\b[^.]*\b(?:from|across|between|outside|inside|within)\b|\bno cross[- ](?:feature|package|module)? ?imports?\b|\bcross[- ]feature imports?\b|\bkhong (?:duoc )?import\b|\bimport qua\b/
    ),
    check: ({ facts, text }) => {
      const paths = quotedPaths(text);
      const group = JSON.stringify(paths.length > 0 ? paths : ['REPLACE/WITH/PATH/*']);
      const message = JSON.stringify(clip(text, 120));
      return eslintOutcome(
        {
          names: ['no-restricted-imports', 'import/no-restricted-paths', '@typescript-eslint/no-restricted-imports'],
          add: [{ name: 'no-restricted-imports', value: `["error", { "patterns": [{ "group": ${group}, "message": ${message} }] }]` }],
          title: 'no-restricted-imports: error with the paths of the statement',
        },
        facts
      );
    },
  },
  {
    id: 'package-manager',
    matches: test(
      /\b(?:use|uses|using|always use|only use|prefer|dung|su dung)\s+(?:pnpm|yarn|npm|bun)\b|\bnever use (?:pnpm|yarn|npm|bun)\b|\bkhong (?:duoc )?dung (?:pnpm|yarn|npm|bun)\b|\bpackage manager\b/
    ),
    check: packageManagerEntry,
  },
  {
    id: 'conventional-commits',
    matches: test(/\bconventional[- ]commits?\b|\bcommitlint\b/),
    check: conventionalCommits,
  },
  {
    id: 'no-verify',
    matches: test(/--no-verify\b|\bno[- ]verify\b|\bgit add -a\b|\bgit add \.(?:\s|$)/),
    check: noVerify,
  },
  {
    id: 'tests-required',
    matches: test(
      /\b(?:add|write|include|ship)\s+(?:a |an |some |new |unit |regression )*tests?\b|\bmust have (?:a )?tests?\b|\btests? (?:are |is )?required\b|\bphai co (?:unit )?tests?\b|\b(?:viet|them) (?:unit )?tests?\b/
    ),
    check: testsRequired,
  },
  {
    id: 'comment-language',
    matches: test(
      /\bcomments? (?:in|must be in|should be in|are in|written in) (?:english|vietnamese)\b|\b(?:english|vietnamese) comments?\b|\bcomments? bang tieng\b|\bviet comments? bang\b/
    ),
    check: commentLanguage,
  },
];

export interface CatalogVerdict {
  enforcedBy?: Enforcement[];
  verdict: Verdict;
  suggestions: Suggestion[];
  basis: string[];
  confidence: number;
}

/**
 * The catalog's answer for one statement. A statement can match several entries: a conflict wins; prose entries only
 * count when nothing else matched; all enforced is `enforced`, all enforceable is `enforceable`, anything mixed is `partly`.
 * No match at all is `prose` with confidence 0, left for the LLM step (§3.4).
 */
export function catalogVerdict(text: string, facts: RepoFacts | null): CatalogVerdict {
  const norm = foldText(text);
  const hits = CATALOG.filter((entry) => entry.matches(norm)).map((entry) => ({ entry, outcome: entry.check({ facts, text, norm }) }));
  if (hits.length === 0) return { verdict: 'prose', suggestions: [], basis: [], confidence: 0 };
  const checks = hits.filter((hit) => hit.outcome.verdict !== 'prose');
  const used = checks.length > 0 ? checks : hits;
  const outcomes = used.map((hit) => hit.outcome);
  const verdicts = new Set(outcomes.map((outcome) => outcome.verdict));
  let verdict: Verdict;
  if (verdicts.has('conflict')) verdict = 'conflict';
  else if (verdicts.size === 1) verdict = outcomes[0]!.verdict;
  else verdict = 'partly';
  const suggestions: Suggestion[] = [];
  for (const outcome of outcomes)
    for (const item of outcome.suggestions)
      if (!suggestions.some((known) => known.kind === item.kind && known.file === item.file && known.title === item.title)) suggestions.push(item);
  const basis = used.flatMap((hit) => [`catalog: ${hit.entry.id}`, ...hit.outcome.basis]);
  const confidence = Math.min(...outcomes.map((outcome) => outcome.confidence));
  if (verdict === 'enforced')
    return { verdict, suggestions: [], basis, confidence, enforcedBy: outcomes.flatMap((item) => (item.reference ? [item.reference] : [])) };
  return { verdict, suggestions, basis, confidence };
}
