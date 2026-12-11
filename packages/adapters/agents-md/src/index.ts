import { hasBetween, replaceBetween, ruleAppliesTo, type CanonicalRule, type OutputFile } from '@acc/core';

export const adapterId = 'agents-md' as const;
const BEGIN = '<!-- acc:begin -->';
const END = '<!-- acc:end -->';

export function mergeAccRegion(existing: string, inner: string): string {
  const block = `${BEGIN}\n${inner.trim()}\n${END}\n`;
  if (hasBetween(existing, BEGIN, END)) return replaceBetween(existing, BEGIN, END, block, { firstOnly: true, eatNewline: true });
  const base = existing.trimEnd();
  return `${base}${base ? '\n\n' : ''}${block}`;
}

export function renderAgentsMd(rules: CanonicalRule[], rulesVersion: string, existing = ''): OutputFile[] {
  const visible = rules.filter((rule) => ruleAppliesTo(rule, adapterId));
  const lines = [`# ACC`, '', `Rules ${rulesVersion}. Overview only.`, ''];
  for (const rule of visible) {
    lines.push(`- **${rule.title}** (\`${rule.id}\`, ${rule.activation})`);
  }
  lines.push('');
  return [
    {
      path: 'AGENTS.md',
      scope: 'workspace',
      targetId: adapterId,
      content: mergeAccRegion(existing, lines.join('\n')),
    },
  ];
}
