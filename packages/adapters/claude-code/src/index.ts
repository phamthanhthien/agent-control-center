import {
  claudeAgentName,
  mergeTiers,
  renderClaudeAgent,
  ruleAppliesTo,
  type ResolvedRole,
  type TierMap,
  type CanonicalRule,
  type CanonicalSkill,
  type HookPolicy,
  type HooksCapability,
  type McpServer,
  type OutputFile,
  type SpeckitSkillCopy,
  type GuardHookOptions,
  type TelemetryHookOptions,
} from '@acc/core';
import { normalizeClaude, shimExec, stdoutFor } from '@acc/hooks-runtime';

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

/**
 * `.claude/agents/<name>.md` for each role, sorted by file name. Real files with a managed marker (`ownership: 'marker'`):
 * the sync engine replaces or deletes one only when it can prove ACC wrote it.
 */
export function renderClaudeAgents(roles: readonly ResolvedRole[], tiers: TierMap = mergeTiers()): OutputFile[] {
  return roles
    .map((role) => ({ file: claudeAgentName(role), role }))
    .sort((left, right) => (left.file < right.file ? -1 : left.file > right.file ? 1 : 0))
    .map(({ file, role }) => ({
      path: `.claude/agents/${file}.md`,
      scope: 'workspace' as const,
      targetId: adapterId,
      ownership: 'marker' as const,
      content: renderClaudeAgent(role, tiers),
    }));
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
  const patch = Object.fromEntries(
    servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url, ...(server.env ? { env: server.env } : {}) }])
  );
  return [{ path: '.mcp.json', scope: 'workspace', targetId: adapterId, format: 'json-merge', mergeKey: 'mcpServers', content: JSON.stringify(patch) }];
}

const CLAUDE_EVENTS: HooksCapability['events'] = [
  { canonical: 'resync', native: 'SessionStart' },
  { canonical: 'session.start', native: 'SessionStart' },
  { canonical: 'session.end', native: 'SessionEnd', timeout: 1 },
  { canonical: 'tool.call', native: 'PostToolUse', matcher: '*', async: true },
  // Async normally. With the loop guard on it is rendered sync, so the 3rd failure is on disk before the 4th PreToolUse.
  { canonical: 'tool.failed', native: 'PostToolUseFailure', matcher: '*', async: true },
  { canonical: 'subagent.start', native: 'SubagentStart', async: true },
  { canonical: 'subagent.stop', native: 'SubagentStop' },
  // Session content. Async: Claude never waits for it, and it prints nothing (stdout would enter the context).
  { canonical: 'turn.start', native: 'UserPromptSubmit', async: true },
  { canonical: 'turn.stop', native: 'Stop' },
  { canonical: 'turn.error', native: 'StopFailure' },
  { canonical: 'context.compact', native: 'PreCompact' },
  { canonical: 'rules.loaded', native: 'InstructionsLoaded', async: true },
  { canonical: 'model.switch', native: 'PostModelSwitch', async: true },
];

/**
 * The only hook ACC registers that can block a tool call. No reads or searches: they are the most frequent calls and
 * rarely loop harmfully, and every matched call starts a Node process. The hook never prints `allow`, which would skip the
 * user's own permission prompts; it prints a `deny` for the 4th identical failing call and nothing otherwise.
 */
const CLAUDE_GUARD_EVENTS: HooksCapability['events'] = [
  { canonical: 'tool.call', native: 'PreToolUse', matcher: 'Bash|PowerShell|Edit|MultiEdit|Write|NotebookEdit|WebFetch|mcp__.*', timeout: 2, guard: 'loop' },
];

export const claudeHooks: HooksCapability = {
  format: 'claude-settings',
  events: CLAUDE_EVENTS,
  stdout: (native) => stdoutFor(adapterId, native),
  paths: { workspace: '.claude/settings.local.json', user: '.claude/settings.json' },
  normalize: normalizeClaude,
};

export interface HookRenderOptions {
  telemetry?: TelemetryHookOptions;
  /** Blocking guard hooks. Rendered only together with `telemetry`, which records the results they read. */
  guard?: GuardHookOptions;
  scope?: 'workspace' | 'user';
}

const RESYNC_EVENT: Record<string, string> = { sessionStart: 'SessionStart' };

/** Claude Code `settings.json`: `hooks.<Event>[{ matcher?, hooks: [{ type, command }] }]`. */
export function renderClaudeHooks(hooks: HookPolicy[], delivery: 'local' | 'commit', options: HookRenderOptions = {}): OutputFile[] {
  const scope = options.scope ?? 'workspace';
  const patch: Record<string, unknown[]> = {};
  for (const hook of hooks) {
    const event = RESYNC_EVENT[hook.event];
    if (event) patch[event] = [...(patch[event] ?? []), { hooks: [{ type: 'command', command: hook.command }] }];
  }
  if (options.telemetry) {
    const { node, shim } = options.telemetry;
    for (const event of CLAUDE_EVENTS.filter((item) => item.canonical !== 'resync')) {
      const entry: Record<string, unknown> = { type: 'command', ...shimExec(node, shim, adapterId, event.native) };
      const sync = options.guard?.loop === true && event.native === 'PostToolUseFailure';
      if (event.async && !sync) entry.async = true;
      entry.timeout = sync ? 2 : (event.timeout ?? 5);
      patch[event.native] = [...(patch[event.native] ?? []), { ...(event.matcher ? { matcher: event.matcher } : {}), hooks: [entry] }];
    }
    for (const event of options.guard?.loop ? CLAUDE_GUARD_EVENTS : []) {
      const entry = { type: 'command', ...shimExec(node, shim, adapterId, event.native), timeout: event.timeout ?? 2 };
      patch[event.native] = [...(patch[event.native] ?? []), { ...(event.matcher ? { matcher: event.matcher } : {}), hooks: [entry] }];
    }
  }
  if (Object.keys(patch).length === 0) return [];
  return [
    {
      path: scope === 'user' ? claudeHooks.paths.user! : delivery === 'commit' ? '.claude/settings.json' : '.claude/settings.local.json',
      scope,
      targetId: adapterId,
      format: 'hooks-merge',
      hooksFormat: 'claude-settings',
      content: JSON.stringify({ hooks: patch }),
    },
  ];
}

/** Spec Kit skills for a repo where Spec Kit did not install this tool. Content is Spec Kit's, unchanged. */
export function renderClaudeSpeckitSkills(skills: SpeckitSkillCopy[]): OutputFile[] {
  return skills.map((skill) => ({
    path: `.claude/skills/${skill.name}/SKILL.md`,
    scope: 'workspace',
    targetId: adapterId,
    content: skill.markdown,
  }));
}
