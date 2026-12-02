import {
  ruleAppliesTo,
  type CanonicalRule,
  type CanonicalSkill,
  type HookPolicy,
  type HooksCapability,
  type McpServer,
  type OutputFile,
  type SpeckitSkillCopy,
  type TelemetryHookOptions,
} from '@acc/core';
import { normalizeCursor, shimCommand, stdoutFor } from '@acc/hooks-runtime';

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
  const patch = Object.fromEntries(
    servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url, ...(server.env ? { env: server.env } : {}) }])
  );
  return [{ path: '.cursor/mcp.json', scope: 'workspace', targetId: adapterId, format: 'json-merge', mergeKey: 'mcpServers', content: JSON.stringify(patch) }];
}

/**
 * Cursor hook events ACC registers. No permission hooks except `beforeSubmitPrompt` (needed for the prompt text): it
 * always exits 0 and prints exactly `{"continue":true}`, so a bad answer cannot block the prompt.
 */
const CURSOR_EVENTS: HooksCapability['events'] = [
  { canonical: 'resync', native: 'sessionStart' },
  { canonical: 'session.start', native: 'sessionStart' },
  { canonical: 'session.end', native: 'sessionEnd' },
  { canonical: 'tool.call', native: 'postToolUse' },
  { canonical: 'tool.failed', native: 'postToolUseFailure' },
  { canonical: 'mcp.call', native: 'afterMCPExecution' },
  { canonical: 'file.edit', native: 'afterFileEdit' },
  { canonical: 'subagent.stop', native: 'subagentStop' },
  { canonical: 'context.compact', native: 'preCompact' },
  { canonical: 'turn.stop', native: 'stop' },
  // Session content. `beforeSubmitPrompt` can block a prompt, so the hook always prints `{"continue":true}`.
  { canonical: 'turn.start', native: 'beforeSubmitPrompt' },
  { canonical: 'agent.reply', native: 'afterAgentResponse' },
  { canonical: 'agent.thought', native: 'afterAgentThought' },
  { canonical: 'shell.exec', native: 'afterShellExecution' },
];

export const cursorHooks: HooksCapability = {
  format: 'cursor-v1',
  events: CURSOR_EVENTS,
  stdout: (native) => stdoutFor(adapterId, native),
  paths: { workspace: '.cursor/hooks.json', user: '.cursor/hooks.json' },
  needsTrust: 'workspace-trust',
  normalize: normalizeCursor,
};

export interface HookRenderOptions {
  telemetry?: TelemetryHookOptions;
  /** `user` writes to the home directory instead of the workspace. */
  scope?: 'workspace' | 'user';
}

/** Cursor `.cursor/hooks.json`: `version: 1`, and ACC entries are appended after the user's (spec-phase1 §10.2). */
export function renderCursorHooks(hooks: HookPolicy[], options: HookRenderOptions = {}): OutputFile[] {
  const grouped: Record<string, Record<string, unknown>[]> = {};
  for (const hook of hooks) grouped[hook.event] = [...(grouped[hook.event] ?? []), { command: hook.command }];
  if (options.telemetry) {
    const { node, shim } = options.telemetry;
    for (const event of CURSOR_EVENTS.filter((item) => item.canonical !== 'resync')) {
      grouped[event.native] = [...(grouped[event.native] ?? []), { command: shimCommand(node, shim, adapterId, event.native), timeout: event.timeout ?? 5 }];
    }
  }
  if (Object.keys(grouped).length === 0) return [];
  return [
    {
      path: cursorHooks.paths.workspace,
      scope: options.scope ?? 'workspace',
      targetId: adapterId,
      format: 'hooks-merge',
      hooksFormat: 'cursor-v1',
      content: JSON.stringify({ hooks: grouped }),
    },
  ];
}

/** Spec Kit skills for a repo where Spec Kit did not install this tool. Content is Spec Kit's, unchanged. */
export function renderCursorSpeckitSkills(skills: SpeckitSkillCopy[]): OutputFile[] {
  return skills.map((skill) => ({
    path: `.cursor/skills/${skill.name}/SKILL.md`,
    scope: 'workspace',
    targetId: adapterId,
    content: skill.markdown,
  }));
}
