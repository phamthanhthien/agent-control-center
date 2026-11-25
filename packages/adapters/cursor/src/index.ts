import { ruleAppliesTo, type CanonicalRule, type OutputFile } from '@acc/core';

export const adapterId = 'cursor' as const;

function yamlString(value: string): string {
  return JSON.stringify(value);
}

export function renderCursor(rules: CanonicalRule[]): OutputFile[] {
  return rules
    .filter((rule) => ruleAppliesTo(rule, adapterId))
    .map((rule) => {
      const lines = ['---'];
      if (rule.activation !== 'manual' && rule.description) lines.push(`description: ${yamlString(rule.description)}`);
      if (rule.activation === 'glob' && rule.globs) lines.push(`globs: ${yamlString(rule.globs.join(', '))}`);
      lines.push(`alwaysApply: ${rule.activation === 'always' ? 'true' : 'false'}`);
      lines.push('---', '', rule.body.trimEnd(), '');
      return {
        path: `.cursor/rules/acc/${rule.id}.mdc`,
        scope: rule.scope,
        targetId: adapterId,
        content: lines.join('\n'),
      };
    });
}
