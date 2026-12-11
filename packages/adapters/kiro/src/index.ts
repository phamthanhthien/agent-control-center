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
import { normalizeKiro, shimCommand, stdoutFor } from '@acc/hooks-runtime';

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
  const patch = Object.fromEntries(
    servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url, ...(server.env ? { env: server.env } : {}) }])
  );
  return [
    { path: '.kiro/settings/mcp.json', scope: 'workspace', targetId: adapterId, format: 'json-merge', mergeKey: 'mcpServers', content: JSON.stringify(patch) },
  ];
}

/**
 * Kiro IDE 1.x reads `.kiro/hooks/*.json` (v1 schema, PascalCase triggers). Checked on IDE 1.4.154 (26/11/2026): the
 * agent registers these files and runs them in-process, but only in a trusted workspace
 * (`hooks.v2.executionDisabledUntrustedWorkspace` in the IDE log otherwise). `SubagentStop` is not a trigger there
 * ("Hook trigger is not a recognized name"), so it is not registered.
 * Not registered here: PreToolUse, PreTaskExec. The IDE blocks a Pre Tool Use call on any non-zero exit, so a stale node path
 * would block every tool call. The stuck loop breaker uses kiro-cli's `preToolUse` instead (`KIRO_CLI_GUARD_EVENTS`), where only
 * exit code 2 blocks. UserPromptSubmit is registered for session content; the hook
 * prints nothing and always exits 0, so it never blocks and never adds to the agent context.
 */
const KIRO_EVENTS: (HooksCapability['events'][number] & { name: string; matcher?: string })[] = [
  { canonical: 'session.start', native: 'SessionStart', name: 'acc-session-start' },
  // Session content: the prompt. The hook prints nothing, because UserPromptSubmit stdout enters the agent context.
  { canonical: 'turn.start', native: 'UserPromptSubmit', name: 'acc-prompt' },
  { canonical: 'turn.stop', native: 'Stop', name: 'acc-stop' },
  // `*` states "every tool" explicitly; without it the IDE logs a warning per load.
  { canonical: 'tool.call', native: 'PostToolUse', name: 'acc-post-tool', matcher: '*' },
  { canonical: 'file.edit', native: 'PostFileCreate', name: 'acc-file-create' },
  { canonical: 'file.edit', native: 'PostFileSave', name: 'acc-file-save' },
  { canonical: 'file.edit', native: 'PostFileDelete', name: 'acc-file-delete' },
  { canonical: 'spec.task', native: 'PostTaskExec', name: 'acc-task-done' },
  { canonical: 'context.compact', native: 'PreCompact', name: 'acc-pre-compact' },
  { canonical: 'session.end', native: 'SessionEnd', name: 'acc-session-end' },
];

/**
 * kiro-cli 2.x keeps hooks in the agent config: `"hooks": { "<camelCase>": [{ "matcher"?, "command" }] }`.
 * Payload on 2.27.1: `cwd`, `hook_event_name`, `session_id`; tool events add `tool_name`, `tool_input`
 * (`tool_response` after the call); `userPromptSubmit` adds `prompt`; `stop` adds `assistant_response`. Only these four
 * are registered.
 */
const KIRO_CLI_EVENTS: (HooksCapability['events'][number] & { cliName: string })[] = [
  { canonical: 'session.start', native: 'agentSpawn', cliName: 'agentSpawn' },
  { canonical: 'turn.start', native: 'userPromptSubmit', cliName: 'userPromptSubmit' },
  { canonical: 'tool.call', native: 'postToolUse', cliName: 'postToolUse' },
  { canonical: 'turn.stop', native: 'stop', cliName: 'stop' },
];

/** kiro-cli only: exit code 2 blocks, any other code warns and proceeds. The agent config entry carries its own 2 s timeout. */
const KIRO_CLI_GUARD_EVENTS: (HooksCapability['events'][number] & { cliName: string })[] = [
  { canonical: 'tool.call', native: 'preToolUse', cliName: 'preToolUse', timeout: 2, guard: 'loop' },
];

export const kiroHooks: HooksCapability = {
  format: 'kiro-v1',
  events: KIRO_EVENTS.map((event) => ({ canonical: event.canonical, native: event.native, timeout: event.timeout })),
  stdout: (native) => stdoutFor(adapterId, native),
  paths: { workspace: '.kiro/hooks/acc-telemetry.json', user: '.kiro/hooks/acc-telemetry.json' },
  normalize: normalizeKiro,
};

export const KIRO_CLI_DEFAULT_AGENT = 'acc';

/** Same normalizer; the file is an agent config, so the path depends on the agent name. */
export const kiroCliHooks: HooksCapability = {
  format: 'kiro-agent',
  events: KIRO_CLI_EVENTS.map((event) => ({ canonical: event.canonical, native: event.native })),
  stdout: (native) => stdoutFor(adapterId, native),
  paths: { workspace: `.kiro/agents/${KIRO_CLI_DEFAULT_AGENT}.json`, user: `.kiro/agents/${KIRO_CLI_DEFAULT_AGENT}.json` },
  normalize: normalizeKiro,
};

/** Agent names ACC may write into. `kirocrew-*` agents belong to Kiro Crew and are never touched. */
export function validKiroAgentName(name: string): boolean {
  return /^[A-Za-z0-9][\w.-]{0,60}$/.test(name) && !name.startsWith('kirocrew-');
}

export function kiroCliAgentPath(agent: string): string {
  return `.kiro/agents/${agent}.json`;
}

export interface HookRenderOptions {
  telemetry?: TelemetryHookOptions;
  /** Blocking guard hooks. Rendered only together with `telemetry`, and only into the kiro-cli agent config. */
  guard?: GuardHookOptions;
  scope?: 'workspace' | 'user';
  /**
   * kiro-cli agent that receives the hooks (written to `~/.kiro/agents/<name>.json`). Unset means kiro-cli hooks are
   * not rendered at all: ACC does not guess which of the owner's agents to touch.
   */
  cliAgent?: string;
}

const RESYNC_TRIGGER: Record<string, string> = { sessionStart: 'SessionStart' };

/** `.kiro/hooks/acc-resync.json`, `.kiro/hooks/acc-telemetry.json` (IDE) and `~/.kiro/agents/<agent>.json` (kiro-cli 2.x). */
export function renderKiroHooks(hooks: HookPolicy[], options: HookRenderOptions = {}): OutputFile[] {
  const scope = options.scope ?? 'workspace';
  const files: OutputFile[] = [];
  const resync = hooks
    .filter((hook) => RESYNC_TRIGGER[hook.event])
    .map((hook) => ({ name: 'acc-resync', trigger: RESYNC_TRIGGER[hook.event], action: { type: 'command', command: hook.command } }));
  if (resync.length > 0) {
    files.push({
      path: '.kiro/hooks/acc-resync.json',
      scope,
      targetId: adapterId,
      format: 'hooks-merge',
      hooksFormat: 'kiro-v1',
      content: JSON.stringify({ hooks: resync }),
    });
  }
  if (options.telemetry) {
    const { node, shim } = options.telemetry;
    const entries = KIRO_EVENTS.map((event) => ({
      name: event.name,
      trigger: event.native,
      ...(event.matcher ? { matcher: event.matcher } : {}),
      action: { type: 'command', command: shimCommand(node, shim, adapterId, event.native) },
      timeout: event.timeout ?? 5,
    }));
    files.push({
      path: kiroHooks.paths.workspace,
      scope,
      targetId: adapterId,
      format: 'hooks-merge',
      hooksFormat: 'kiro-v1',
      content: JSON.stringify({ hooks: entries }),
    });
  }
  if (options.cliAgent && validKiroAgentName(options.cliAgent)) {
    const map: Record<string, { command: string; timeout_ms?: number }[]> = {};
    if (options.telemetry) {
      const { node, shim } = options.telemetry;
      for (const event of KIRO_CLI_EVENTS) map[event.cliName] = [{ command: shimCommand(node, shim, adapterId, event.native) }];
      for (const event of options.guard?.loop ? KIRO_CLI_GUARD_EVENTS : [])
        (map[event.cliName] ??= []).push({ command: shimCommand(node, shim, adapterId, event.native), timeout_ms: (event.timeout ?? 2) * 1000 });
    }
    for (const hook of hooks.filter((item) => item.event === 'sessionStart')) (map.agentSpawn ??= []).push({ command: hook.command });
    if (Object.keys(map).length > 0) {
      files.push({
        path: kiroCliAgentPath(options.cliAgent),
        // Agent configs are global (`~/.kiro/agents`): a per-workspace copy would shadow the user's agent of the same name.
        scope: 'user',
        targetId: adapterId,
        format: 'hooks-merge',
        hooksFormat: 'kiro-agent',
        content: JSON.stringify({
          name: options.cliAgent,
          description: 'Default Kiro tools plus ACC telemetry hooks',
          tools: ['*'],
          includeMcpJson: true,
          // Custom agents load nothing from the workspace unless listed here: steering (where the ACC bootstrap rule lives), AGENTS.md and skills.
          resources: KIRO_AGENT_RESOURCES,
          hooks: map,
        }),
      });
    }
  }
  return files;
}

/** What Kiro's default agent loads from a workspace; a dedicated ACC agent needs the same or it misses the bootstrap rule and skills. */
export const KIRO_AGENT_RESOURCES = [
  'file://AGENTS.md',
  'file://README.md',
  'file://.kiro/steering/**/*.md',
  'skill://.kiro/skills/*/SKILL.md',
  'skill://~/.kiro/skills/*/SKILL.md',
];

/** Spec Kit skills for a repo where Spec Kit did not install this tool. Content is Spec Kit's, unchanged. */
export function renderKiroSpeckitSkills(skills: SpeckitSkillCopy[]): OutputFile[] {
  return skills.map((skill) => ({
    path: `.kiro/skills/${skill.name}/SKILL.md`,
    scope: 'workspace',
    targetId: adapterId,
    content: skill.markdown,
  }));
}
