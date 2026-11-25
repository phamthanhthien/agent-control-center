import { ruleAppliesTo, type CanonicalRule, type CanonicalSkill, type HookPolicy, type McpServer, type OutputFile } from '@acc/core';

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

export function renderClaudeSkills(skills: CanonicalSkill[]): OutputFile[] {
  return skills.map((skill) => ({
    path: `.claude/skills/${skill.name}/SKILL.md`,
    scope: skill.scope,
    targetId: adapterId,
    content: `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body.trimEnd()}\n`,
  }));
}

export function renderClaudeMcp(servers: McpServer[]): OutputFile[] {
  const patch = Object.fromEntries(servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url }]));
  return [{ path: '.mcp.json', scope: 'workspace', targetId: adapterId, format: 'json-merge', mergeKey: 'mcpServers', content: JSON.stringify(patch) }];
}

export function renderClaudeHooks(hooks: HookPolicy[], delivery: 'local' | 'commit'): OutputFile[] {
  const patch: Record<string, { command: string }[]> = {};
  for (const hook of hooks) patch[hook.event] = [{ command: hook.command }];
  return [
    {
      path: delivery === 'commit' ? '.claude/settings.json' : '.claude/settings.local.json',
      scope: 'workspace',
      targetId: adapterId,
      format: 'json-merge',
      mergeKey: 'hooks',
      content: JSON.stringify(patch),
    },
  ];
}
