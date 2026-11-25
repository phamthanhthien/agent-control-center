import { ruleAppliesTo, type CanonicalRule, type OutputFile } from '@acc/core';

export const adapterId = 'codex' as const;
const LIMIT = 32 * 1024;

export function renderCodex(rules: CanonicalRule[], rulesVersion: string): OutputFile[] {
  const visible = rules.filter((rule) => ruleAppliesTo(rule, adapterId) && (rule.activation === 'always' || rule.activation === 'glob'));
  const lines = [`# ACC`, '', `Rules ${rulesVersion}. Codex reads this file instead of AGENTS.md in the same directory.`, ''];
  for (const rule of visible) {
    const note = rule.activation === 'glob' ? ` Applies to ${rule.globs?.join(', ')} (Codex does not filter by glob).` : '';
    lines.push(`## ${rule.title}`, '', rule.body.trimEnd(), note.trim() ? `\n${note.trim()}` : '', '');
  }
  let content = `${lines.join('\n').trim()}\n`;
  if (new TextEncoder().encode(content).length > LIMIT - 1024) {
    content = `<!-- ACC: within 1 KiB of Codex 32 KiB project doc limit -->\n${content}`;
  }
  return [{ path: 'AGENTS.override.md', scope: 'workspace', targetId: adapterId, content }];
}
