import type { RepoFacts } from '../registry/scan.js';
import type { Enforcement } from './types.js';
import { strictMode, lineEndings } from './catalog.js';
import { hasTooling, packageManagerName } from './facts.js';

/** Recheck stored references without executing the repo's configuration. */
export function checkPresent({ kind, ref }: Enforcement, facts: RepoFacts): boolean {
  const context = { facts, text: '', norm: '' };
  switch (kind) {
    case 'lint':
      return Array.isArray(facts.eslint.options.rules) && facts.eslint.options.rules.includes(ref);
    case 'types':
      return ref === 'compilerOptions.strict' && strictMode(context).verdict === 'enforced';
    case 'git':
      return ref === 'eol=lf' && lineEndings(context).verdict === 'enforced';
    case 'hook':
      return ref === 'commitlint' && hasTooling(facts, 'commitlint');
    case 'ci':
      return !!facts.packageManager?.includes('@') && ref === 'packageManager=' + packageManagerName(facts);
    default:
      return false;
  }
}
