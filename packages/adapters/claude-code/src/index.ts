import { ruleAppliesTo, type CanonicalRule, type OutputFile } from '@acc/core';

export const adapterId = 'claude-code' as const;

export function renderClaudeCode(rules: CanonicalRule[]): OutputFile[] {
  const files: OutputFile[] = [
    {
      path: 'CLAUDE.local.md',
      scope: 'workspace',
      targetId: adapterId,
      content: '# ACC\n\n@AGENTS.md\n',
    },
  ];
  for (const rule of rules.filter((item) => ruleAppliesTo(item, adapterId))) {
    if (rule.activation === 'auto' || rule.activation === 'manual') {
      files.push({
        path: `.claude/skills/${rule.id}/SKILL.md`,
        scope: rule.scope,
        targetId: adapterId,
        content: `---\nname: ${rule.id}\ndescription: ${JSON.stringify(rule.description ?? rule.title)}\n---\n\n${rule.body.trimEnd()}\n`,
      });
      continue;
    }
    const front = rule.activation === 'glob' ? `---\npaths:\n${(rule.globs ?? []).map((glob) => `  - ${JSON.stringify(glob)}`).join('\n')}\n---\n\n` : '';
    files.push({
      path: `.claude/rules/acc/${rule.id}.md`,
      scope: rule.scope,
      targetId: adapterId,
      content: `${front}${rule.body.trimEnd()}\n`,
    });
  }
  return files;
}
