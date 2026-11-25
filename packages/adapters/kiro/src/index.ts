import { ruleAppliesTo, type CanonicalRule, type OutputFile } from '@acc/core';

export const adapterId = 'kiro' as const;

const inclusion = { always: 'always', glob: 'fileMatch', auto: 'auto', manual: 'manual' } as const;

export function renderKiro(rules: CanonicalRule[]): OutputFile[] {
  return rules
    .filter((rule) => ruleAppliesTo(rule, adapterId))
    .map((rule) => {
      const lines = ['---', `inclusion: ${inclusion[rule.activation]}`];
      if (rule.activation === 'glob' && rule.globs) {
        lines.push('fileMatchPattern:');
        for (const glob of rule.globs) lines.push(`  - ${JSON.stringify(glob)}`);
      }
      if (rule.activation === 'auto') {
        lines.push(`name: ${rule.id}`, `description: ${JSON.stringify(rule.description ?? rule.title)}`);
      }
      lines.push('---', '', rule.body.trimEnd(), '');
      return {
        path: `.kiro/steering/acc-${rule.id}.md`,
        scope: rule.scope,
        targetId: adapterId,
        content: lines.join('\n'),
      };
    });
}
