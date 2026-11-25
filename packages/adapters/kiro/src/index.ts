import { ruleAppliesTo, type CanonicalRule, type CanonicalSkill, type HookPolicy, type McpServer, type OutputFile } from '@acc/core';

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

export function renderKiroSkills(skills: CanonicalSkill[]): OutputFile[] {
  return skills.map((skill) => ({
    path: `.kiro/steering/acc-skill-${skill.name}.md`,
    scope: skill.scope,
    targetId: adapterId,
    content: `---\ninclusion: ${skill.invocation === 'manual' ? 'manual' : 'auto'}\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body.trimEnd()}\n`,
  }));
}

export function renderKiroMcp(servers: McpServer[]): OutputFile[] {
  const patch = Object.fromEntries(servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url }]));
  return [
    { path: '.kiro/settings/mcp.json', scope: 'workspace', targetId: adapterId, format: 'json-merge', mergeKey: 'mcpServers', content: JSON.stringify(patch) },
  ];
}

export function renderKiroHooks(hooks: HookPolicy[]): OutputFile[] {
  return hooks.map((hook) => ({
    path: `.kiro/hooks/acc-${hook.event}.json`,
    scope: 'workspace',
    targetId: adapterId,
    content: `${JSON.stringify({ version: 'v1', hooks: [{ name: `acc-${hook.event}`, trigger: hook.event, action: { type: 'command', command: hook.command } }] }, null, 2)}\n`,
  }));
}
