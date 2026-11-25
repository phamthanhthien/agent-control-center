import { ruleAppliesTo, type CanonicalRule, type CanonicalSkill, type HookPolicy, type McpServer, type OutputFile } from '@acc/core';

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

export function renderCursorSkills(skills: CanonicalSkill[]): OutputFile[] {
  return skills
    .filter((skill) => skill.targets.include.includes('*') || skill.targets.include.includes(adapterId))
    .filter((skill) => !skill.targets.exclude.includes(adapterId))
    .map((skill) => ({
      path: `.cursor/skills/${skill.name}/SKILL.md`,
      scope: skill.scope,
      targetId: adapterId,
      content: `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body.trimEnd()}\n`,
    }));
}

export function renderCursorMcp(servers: McpServer[]): OutputFile[] {
  const patch = Object.fromEntries(servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url }]));
  return [{ path: '.cursor/mcp.json', scope: 'workspace', targetId: adapterId, format: 'json-merge', mergeKey: 'mcpServers', content: JSON.stringify(patch) }];
}

export function renderCursorHooks(hooks: HookPolicy[]): OutputFile[] {
  const grouped: Record<string, { command: string }[]> = {};
  for (const hook of hooks) grouped[hook.event] = [...(grouped[hook.event] ?? []), { command: hook.command }];
  return [{ path: '.cursor/hooks.json', scope: 'workspace', targetId: adapterId, format: 'json-merge', mergeKey: 'hooks', content: JSON.stringify(grouped) }];
}
