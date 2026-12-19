import { describe, expect, it } from 'vitest';
import type { PackageFacts, RepoFacts } from '../registry/scan.js';
import { CATALOG, catalogVerdict, foldText } from './catalog.js';
import { checkPresent } from './enforcement.js';
import { FLAT_CONFIG_NOT_READ } from './eslint.js';

const pkg = (over: Partial<PackageFacts> = {}): PackageFacts => ({ name: 'app', frameworks: [], tooling: [], scripts: {}, ...over });

function facts(over: Partial<RepoFacts> = {}): RepoFacts {
  return {
    schema: 1,
    workspaceId: 'app',
    packageManager: null,
    monorepo: null,
    root: pkg(),
    packages: [],
    tsconfigs: [],
    prettier: { files: [], options: {} },
    eslint: { files: [], options: {} },
    gitattributes: [],
    layout: [],
    existingGuidance: [],
    specKit: { present: false, constitutionHeadings: [] },
    ...over,
  };
}

const eslintJson = (rules: string[]) => ({ files: ['.eslintrc.json'], options: { rules } });

it('rechecks every catalog enforcement reference and detects removed checks', () => {
  const repo = facts({
    eslint: eslintJson(['no-console']),
    root: pkg({ tooling: ['commitlint'] }),
    tsconfigs: [{ file: 'tsconfig.json', strict: true, extends: null, baseUrl: null, jsx: null, paths: {} }],
    packageManager: 'pnpm@10',
    gitattributes: ['* text=auto eol=lf'],
  });
  for (const text of ['No console.log', 'Strict mode', 'Use pnpm', 'LF line endings', 'Conventional commits']) {
    const refs = catalogVerdict(text, repo).enforcedBy;
    expect(refs).toHaveLength(1);
    expect(checkPresent(refs![0]!, repo)).toBe(true);
    expect(checkPresent(refs![0]!, facts())).toBe(false);
  }
  expect(checkPresent({ kind: 'acc-guard', ref: 'proposal' }, repo)).toBe(false);
});

describe('foldText', () => {
  it('lowercases, folds accents and removes code ticks and emphasis', () => {
    expect(foldText('**Không** dùng `any`, xuống dòng Đẹp')).toBe('khong dung any , xuong dong dep');
  });
});

describe('catalog entries are listed once each', () => {
  it('has the ten entries of the design with unique ids', () => {
    expect(CATALOG.map((entry) => entry.id)).toEqual([
      'lf-line-endings',
      'no-explicit-any',
      'ts-strict',
      'no-console',
      'restricted-imports',
      'package-manager',
      'conventional-commits',
      'no-verify',
      'tests-required',
      'comment-language',
    ]);
  });
});

function matched(text: string): string[] {
  const norm = foldText(text);
  return CATALOG.filter((entry) => entry.matches(norm)).map((entry) => entry.id);
}

describe('statement matching in English and Vietnamese', () => {
  const cases: [string, string][] = [
    ['lf-line-endings', 'Always write `\\n` line endings in files ACC manages.'],
    ['lf-line-endings', 'Dùng kiểu xuống dòng LF cho mọi file.'],
    ['no-explicit-any', 'Never use any in TypeScript.'],
    ['no-explicit-any', 'No `any`.'],
    ['no-explicit-any', 'Không dùng any.'],
    ['ts-strict', 'TypeScript strict mode stays on.'],
    ['ts-strict', 'Bật chế độ strict null checks.'],
    ['no-console', 'Do not leave console.log in committed code.'],
    ['no-console', 'Không để console trong code.'],
    ['restricted-imports', 'Do not import across feature folders.'],
    ['restricted-imports', 'Không được import qua thư mục feature khác.'],
    ['package-manager', 'Use pnpm for every install.'],
    ['package-manager', 'Dùng pnpm, không dùng npm.'],
    ['package-manager', 'Never use npm here.'],
    ['conventional-commits', 'Commit messages follow Conventional Commits.'],
    ['no-verify', 'Never pass --no-verify to git commit.'],
    ['no-verify', 'Never run git add -A.'],
    ['tests-required', 'Add a test for every bug fix.'],
    ['tests-required', 'Phải có test cho mỗi thay đổi.'],
    ['tests-required', 'Viết test trước khi merge.'],
    ['comment-language', 'Comments in English.'],
    ['comment-language', 'Viết comment bằng tiếng Việt.'],
  ];
  it.each(cases)('%s matches "%s"', (id, text) => {
    expect(matched(text)).toContain(id);
  });

  it('leaves ordinary sentences alone', () => {
    for (const text of [
      'Do not use any library without asking.',
      'Explain every decision in the pull request.',
      'Do not import secrets into the repo.',
      'Add a testing library only after a discussion.',
      'Keep functions short.',
    ])
      expect(matched(text)).toEqual([]);
  });
});

describe('no match', () => {
  it('is prose with confidence 0 and no suggestion', () => {
    expect(catalogVerdict('Be kind to the next reader.', facts())).toEqual({ verdict: 'prose', suggestions: [], basis: [], confidence: 0 });
  });
});

describe('without repo facts', () => {
  it('is enforceable for a known check and prose for a language rule', () => {
    const any = catalogVerdict('No any.', null);
    expect(any.verdict).toBe('enforceable');
    expect(any.suggestions[0]).toMatchObject({ kind: 'lint', file: 'eslint.config.mjs', title: '@typescript-eslint/no-explicit-any: error' });
    expect(catalogVerdict('Use pnpm.', null).verdict).toBe('enforceable');
    expect(catalogVerdict('Comments in English.', null).verdict).toBe('prose');
  });
});

describe('lf-line-endings', () => {
  const text = 'Always write LF line endings.';

  it('is enforced by .gitattributes eol=lf with Prettier unset or lf', () => {
    const attrs = ['* text=auto eol=lf'];
    const unset = catalogVerdict(text, facts({ gitattributes: attrs, prettier: { files: ['.prettierrc'], options: {} } }));
    expect(unset).toMatchObject({ verdict: 'enforced', suggestions: [] });
    expect(unset.basis).toContain('gitattributes: * text=auto eol=lf');
    expect(catalogVerdict(text, facts({ gitattributes: attrs, prettier: { files: ['.prettierrc'], options: { endOfLine: 'lf' } } })).verdict).toBe('enforced');
  });

  it('is enforceable when no line of .gitattributes sets eol=lf for everything', () => {
    for (const gitattributes of [[], ['*.sh text eol=lf'], ['* text=auto']]) {
      const result = catalogVerdict(text, facts({ gitattributes }));
      expect(result.verdict).toBe('enforceable');
      expect(result.suggestions.map((item) => item.file)).toEqual(['.gitattributes']);
    }
    const withPrettier = catalogVerdict(text, facts({ prettier: { files: ['.prettierrc'], options: { endOfLine: 'auto' } } }));
    expect(withPrettier.suggestions.map((item) => item.kind)).toEqual(['git', 'format']);
  });

  it('is a conflict when Prettier endOfLine is crlf or .gitattributes says eol=crlf', () => {
    const prettier = catalogVerdict(
      text,
      facts({ gitattributes: ['* text=auto eol=lf'], prettier: { files: ['.prettierrc'], options: { endOfLine: 'crlf' } } })
    );
    expect(prettier.verdict).toBe('conflict');
    expect(prettier.basis).toContain('prettier.options.endOfLine: crlf');
    expect(prettier.suggestions[0]).toMatchObject({ kind: 'format', snippet: '{ "endOfLine": "lf" }' });
    expect(catalogVerdict(text, facts({ gitattributes: ['* text eol=crlf'] })).verdict).toBe('conflict');
  });

  it('is partly when the statement also asks for hashing and only the line endings are enforced', () => {
    const both = 'Always write `\\n` line endings in files ACC manages. Hash them after converting CRLF to LF.';
    const result = catalogVerdict(both, facts({ gitattributes: ['* text=auto eol=lf'], root: pkg({ scripts: { test: 'vitest run' }, tooling: ['vitest'] }) }));
    expect(result.verdict).toBe('partly');
    expect(result.suggestions).toHaveLength(1);
    expect(result.suggestions[0]).toMatchObject({ kind: 'test', verify: 'npm run test' });
    expect(result.suggestions[0]?.snippet).toContain("from 'vitest'");
    expect(result.suggestions[0]?.snippet).toContain("contentHash('a\\r\\nb\\r\\n')");
    expect(result.basis.join(' ')).toContain('hashing half');
    const jest = catalogVerdict(both, facts({ gitattributes: ['* text=auto eol=lf'], root: pkg({ tooling: ['jest'] }) }));
    expect(jest.suggestions[0]?.snippet).not.toContain('vitest');
    const without = catalogVerdict(both, facts());
    expect(without.verdict).toBe('enforceable');
    expect(without.suggestions.map((item) => item.kind)).toEqual(['git', 'test']);
  });
});

describe('ESLint checks', () => {
  it('no-explicit-any: enforced when a JSON config lists it, enforceable otherwise, partly behind a flat config', () => {
    const text = 'Never use any.';
    expect(catalogVerdict(text, facts({ eslint: eslintJson(['@typescript-eslint/no-explicit-any']) })).verdict).toBe('enforced');
    const missing = catalogVerdict(
      text,
      facts({ eslint: eslintJson(['no-console']), packageManager: 'pnpm@10.0.0', root: pkg({ scripts: { lint: 'eslint .' } }) })
    );
    expect(missing.verdict).toBe('enforceable');
    expect(missing.suggestions[0]).toMatchObject({ kind: 'lint', file: '.eslintrc.json', verify: 'pnpm lint' });
    expect(missing.suggestions[0]?.snippet).toBe('  "rules": {\n    "@typescript-eslint/no-explicit-any": "error"\n  }');
    const flat = catalogVerdict(text, facts({ eslint: { files: ['eslint.config.mjs'], options: {} } }));
    expect(flat.verdict).toBe('partly');
    expect(flat.basis).toContain(FLAT_CONFIG_NOT_READ);
    expect(flat.suggestions[0]?.snippet).toBe('{\n  rules: {\n    "@typescript-eslint/no-explicit-any": "error",\n  },\n},');
    const none = catalogVerdict(text, facts());
    expect(none.verdict).toBe('enforceable');
    expect(none.suggestions[0]).toMatchObject({ file: 'eslint.config.mjs', needs: ['eslint', 'typescript-eslint'], verify: 'npx eslint .' });
  });

  it('no-console: enforced by the rule, and a rule set to off does not count', () => {
    expect(catalogVerdict('No console.log.', facts({ eslint: eslintJson(['no-console']) })).verdict).toBe('enforced');
    expect(catalogVerdict('No console.log.', facts({ eslint: eslintJson([]) })).verdict).toBe('enforceable');
  });

  it('restricted-imports: either rule counts, and the snippet carries the paths of the text', () => {
    const text = 'Do not import from `src/features/*` across features.';
    expect(catalogVerdict(text, facts({ eslint: eslintJson(['import/no-restricted-paths']) })).verdict).toBe('enforced');
    expect(catalogVerdict(text, facts({ eslint: eslintJson(['no-restricted-imports']) })).verdict).toBe('enforced');
    const open = catalogVerdict(text, facts({ eslint: eslintJson([]) }));
    expect(open.verdict).toBe('enforceable');
    expect(open.suggestions[0]?.snippet).toContain('"group": ["src/features/*"]');
    expect(catalogVerdict('Do not import across feature folders.', null).suggestions[0]?.snippet).toContain('REPLACE/WITH/PATH/*');
  });

  it('uses the package.json eslintConfig as the file to change', () => {
    const result = catalogVerdict('No console.log.', facts({ eslint: { files: ['package.json#eslintConfig'], options: { rules: [] } } }));
    expect(result.suggestions[0]?.file).toBe('package.json');
  });
});

describe('ts-strict', () => {
  const text = 'TypeScript strict mode stays on.';
  const config = (file: string, strict: boolean | null, extendsFile: string | null = null) => ({
    file,
    extends: extendsFile,
    baseUrl: null,
    strict,
    jsx: null,
    paths: {},
  });

  it('is enforced when every tsconfig is strict or extends one that sets it', () => {
    const result = catalogVerdict(
      text,
      facts({ tsconfigs: [config('tsconfig.base.json', true), config('packages/a/tsconfig.json', null, '../../tsconfig.base.json')] })
    );
    expect(result).toMatchObject({ verdict: 'enforced', suggestions: [] });
  });

  it('is partly when some tsconfigs set nothing, with the files to change', () => {
    const result = catalogVerdict(text, facts({ tsconfigs: [config('tsconfig.json', true), config('packages/a/tsconfig.json', null)] }));
    expect(result.verdict).toBe('partly');
    expect(result.suggestions.map((item) => item.file)).toEqual(['packages/a/tsconfig.json']);
  });

  it('is enforceable with no tsconfig or none that is strict, and a conflict when one says strict false', () => {
    expect(catalogVerdict(text, facts()).verdict).toBe('enforceable');
    expect(catalogVerdict(text, facts({ tsconfigs: [config('tsconfig.json', null)] })).verdict).toBe('enforceable');
    const conflict = catalogVerdict(text, facts({ tsconfigs: [config('tsconfig.json', false)] }));
    expect(conflict.verdict).toBe('conflict');
    expect(conflict.suggestions[0]?.file).toBe('tsconfig.json');
  });
});

describe('package-manager', () => {
  it('is enforced when package.json sets the same manager', () => {
    expect(catalogVerdict('Use pnpm.', facts({ packageManager: 'pnpm@10.33.4' })).verdict).toBe('enforced');
    expect(catalogVerdict('Never use npm.', facts({ packageManager: 'pnpm@10.33.4' })).verdict).toBe('enforced');
  });

  it('is a conflict when the field names another manager', () => {
    const wanted = catalogVerdict('Dùng pnpm.', facts({ packageManager: 'yarn@4.0.0' }));
    expect(wanted.verdict).toBe('conflict');
    expect(catalogVerdict('Never use npm.', facts({ packageManager: 'npm@10.0.0' })).verdict).toBe('conflict');
  });

  it('is enforceable when the manager is only guessed from a lockfile, with the manager of the statement in the snippet', () => {
    const result = catalogVerdict('Use pnpm.', facts({ packageManager: 'pnpm' }));
    expect(result.verdict).toBe('enforceable');
    expect(result.suggestions.map((item) => item.kind)).toEqual(['ci', 'hook']);
    expect(result.suggestions[0]?.snippet).toBe('"packageManager": "pnpm@<version>"');
    expect(result.suggestions[1]?.needs).toEqual(['only-allow']);
    expect(catalogVerdict('Use yarn.', facts()).basis).toContain('packageManager: not set');
  });
});

describe('conventional-commits', () => {
  it('is enforced by commitlint in any package and enforceable without it', () => {
    const text = 'Commits follow Conventional Commits.';
    expect(catalogVerdict(text, facts({ root: pkg({ tooling: ['commitlint'] }) })).verdict).toBe('enforced');
    expect(catalogVerdict(text, facts({ packages: [{ path: 'packages/a', ...pkg({ tooling: ['commitlint'] }) }] })).verdict).toBe('enforced');
    const open = catalogVerdict(text, facts());
    expect(open.verdict).toBe('enforceable');
    expect(open.suggestions.map((item) => item.file)).toEqual(['commitlint.config.mjs', '.husky/commit-msg']);
  });
});

describe('no-verify', () => {
  it('is enforceable only through an ACC guard proposal, whatever the repo has', () => {
    for (const given of [null, facts({ root: pkg({ tooling: ['commitlint'] }) })]) {
      const result = catalogVerdict('Never use --no-verify.', given);
      expect(result.verdict).toBe('enforceable');
      expect(result.suggestions.map((item) => item.kind)).toEqual(['acc-guard']);
    }
  });
});

describe('tests-required', () => {
  it('is partly when a test script exists (it runs tests, nothing requires one per change) and enforceable without one', () => {
    const text = 'Add a test for every fix.';
    const withScript = catalogVerdict(text, facts({ root: pkg({ scripts: { test: 'vitest run' } }) }));
    expect(withScript.verdict).toBe('partly');
    expect(withScript.suggestions[0]).toMatchObject({ kind: 'ci' });
    expect(catalogVerdict(text, facts()).verdict).toBe('enforceable');
    expect(catalogVerdict(text, facts({ packages: [{ path: 'p', ...pkg({ scripts: { test: 'jest' } }) }] })).verdict).toBe('partly');
  });
});

describe('statements that match several entries', () => {
  it('is partly when one part is enforced and the other is not', () => {
    const result = catalogVerdict('Use pnpm and never use any.', facts({ packageManager: 'pnpm@10.0.0' }));
    expect(result.verdict).toBe('partly');
    expect(result.basis.filter((line) => line.startsWith('catalog: '))).toEqual(['catalog: no-explicit-any', 'catalog: package-manager']);
    expect(result.suggestions.map((item) => item.kind)).toEqual(['lint']);
  });

  it('is a conflict when any part conflicts, and enforced only when every part is', () => {
    expect(catalogVerdict('Use pnpm and no console.log.', facts({ packageManager: 'yarn@4.0.0' })).verdict).toBe('conflict');
    expect(catalogVerdict('Use pnpm and no console.log.', facts({ packageManager: 'pnpm@10.0.0', eslint: eslintJson(['no-console']) })).verdict).toBe(
      'enforced'
    );
  });

  it('lets a check win over prose', () => {
    expect(catalogVerdict('Comments in English and no console.log.', facts()).verdict).toBe('enforceable');
  });

  it('takes the lowest confidence of the parts', () => {
    const result = catalogVerdict(
      'Use pnpm and no console.log.',
      facts({ packageManager: 'pnpm@10.0.0', eslint: { files: ['eslint.config.mjs'], options: {} } })
    );
    expect(result.verdict).toBe('partly');
    expect(result.confidence).toBe(0.4);
  });
});
