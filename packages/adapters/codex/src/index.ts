import {
  ruleAppliesTo,
  type CanonicalRule,
  type CanonicalSkill,
  type HookPolicy,
  type GuardHookOptions,
  type HooksCapability,
  type McpServer,
  type OutputFile,
  type SpeckitSkillCopy,
  type TelemetryHookOptions,
} from '@acc/core';
import { normalizeCodex, shimCommand, stdoutFor } from '@acc/hooks-runtime';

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

export function renderCodexSkills(skills: CanonicalSkill[]): OutputFile[] {
  return skills.map((skill) => ({
    path: `.agents/skills/${skill.name}/SKILL.md`,
    scope: skill.scope,
    targetId: adapterId,
    content: `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body.trimEnd()}\n`,
  }));
}

export function renderCodexMcp(servers: McpServer[]): OutputFile[] {
  const body = servers
    .map((server) => {
      const head = server.url
        ? `[mcp_servers.${server.id}]\nurl = ${JSON.stringify(server.url)}`
        : `[mcp_servers.${server.id}]\ncommand = ${JSON.stringify(server.command ?? '')}\nargs = ${JSON.stringify(server.args ?? [])}`;
      const env = Object.entries(server.env ?? {});
      return env.length > 0 ? `${head}\n\n[mcp_servers.${server.id}.env]\n${env.map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join('\n')}` : head;
    })
    .join('\n\n');
  return [{ path: '.codex/config.toml', scope: 'workspace', targetId: adapterId, format: 'toml-region', content: body }];
}

/** Not registered: PostModelRequest (token usage, A12) and the permission events. */
const CODEX_EVENTS: HooksCapability['events'] = [
  { canonical: 'resync', native: 'SessionStart' },
  { canonical: 'session.start', native: 'SessionStart' },
  { canonical: 'session.end', native: 'SessionEnd' },
  { canonical: 'tool.call', native: 'PostToolUse', async: true },
  { canonical: 'subagent.start', native: 'SubagentStart' },
  { canonical: 'subagent.stop', native: 'SubagentStop' },
  { canonical: 'turn.start', native: 'UserPromptSubmit' },
  { canonical: 'turn.stop', native: 'Stop' },
  { canonical: 'context.compact', native: 'PreCompact' },
];

/**
 * Stuck loop breaker: Bash only. A `PreToolUse` deny is not enforced for `apply_patch` (openai/codex#27833), so ACC does not
 * register it there. Codex asks the user to trust the hook again when its command changes.
 */
const CODEX_GUARD_EVENTS: HooksCapability['events'] = [{ canonical: 'tool.call', native: 'PreToolUse', matcher: 'Bash', timeout: 2, guard: 'loop' }];

export const codexHooks: HooksCapability = {
  format: 'codex-hooks',
  events: CODEX_EVENTS,
  stdout: (native) => stdoutFor(adapterId, native),
  paths: { workspace: '.codex/hooks.json', user: '.codex/hooks.json' },
  needsTrust: 'codex-hooks',
  normalize: normalizeCodex,
};

export interface HookRenderOptions {
  telemetry?: TelemetryHookOptions;
  /** Blocking guard hooks. Rendered only together with `telemetry`, which records the results they read. */
  guard?: GuardHookOptions;
  scope?: 'workspace' | 'user';
}

const RESYNC_EVENT: Record<string, string> = { sessionStart: 'SessionStart' };

/** Codex `hooks.json`: same three-level shape as Claude, but `command` is a plain string. */
export function renderCodexHooks(hooks: HookPolicy[], options: HookRenderOptions = {}): OutputFile[] {
  const patch: Record<string, unknown[]> = {};
  for (const hook of hooks) {
    const event = RESYNC_EVENT[hook.event];
    if (event) patch[event] = [...(patch[event] ?? []), { hooks: [{ type: 'command', command: hook.command }] }];
  }
  if (options.telemetry) {
    const { node, shim } = options.telemetry;
    for (const event of CODEX_EVENTS.filter((item) => item.canonical !== 'resync')) {
      const entry: Record<string, unknown> = { type: 'command', command: shimCommand(node, shim, adapterId, event.native), timeout: event.timeout ?? 5 };
      if (event.async) entry.async = true;
      patch[event.native] = [...(patch[event.native] ?? []), { hooks: [entry] }];
    }
    for (const event of options.guard?.loop ? CODEX_GUARD_EVENTS : []) {
      const entry = { type: 'command', command: shimCommand(node, shim, adapterId, event.native), timeout: event.timeout ?? 2 };
      patch[event.native] = [...(patch[event.native] ?? []), { ...(event.matcher ? { matcher: event.matcher } : {}), hooks: [entry] }];
    }
  }
  if (Object.keys(patch).length === 0) return [];
  return [
    {
      path: codexHooks.paths.workspace,
      scope: options.scope ?? 'workspace',
      targetId: adapterId,
      format: 'hooks-merge',
      hooksFormat: 'codex-hooks',
      content: JSON.stringify({ hooks: patch }),
    },
  ];
}

/** Spec Kit skills for a repo where Spec Kit did not install this tool. Content is Spec Kit's, unchanged. */
export function renderCodexSpeckitSkills(skills: SpeckitSkillCopy[]): OutputFile[] {
  return skills.map((skill) => ({
    path: `.agents/skills/${skill.name}/SKILL.md`,
    scope: 'workspace',
    targetId: adapterId,
    content: skill.markdown,
  }));
}
