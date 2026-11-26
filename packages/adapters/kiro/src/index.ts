import {
  ruleAppliesTo,
  type CanonicalRule,
  type CanonicalSkill,
  type HookPolicy,
  type HooksCapability,
  type McpServer,
  type OutputFile,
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
  const patch = Object.fromEntries(servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url }]));
  return [
    { path: '.kiro/settings/mcp.json', scope: 'workspace', targetId: adapterId, format: 'json-merge', mergeKey: 'mcpServers', content: JSON.stringify(patch) },
  ];
}

/** Kiro triggers are PascalCase. Not registered: PreToolUse, UserPromptSubmit, PreTaskExec (they can block). */
const KIRO_EVENTS: (HooksCapability['events'][number] & { name: string })[] = [
  { canonical: 'session.start', native: 'SessionStart', name: 'acc-session-start' },
  { canonical: 'turn.stop', native: 'Stop', name: 'acc-stop' },
  { canonical: 'tool.call', native: 'PostToolUse', name: 'acc-post-tool' },
  { canonical: 'file.edit', native: 'PostFileCreate', name: 'acc-file-create' },
  { canonical: 'file.edit', native: 'PostFileSave', name: 'acc-file-save' },
  { canonical: 'file.edit', native: 'PostFileDelete', name: 'acc-file-delete' },
  { canonical: 'spec.task', native: 'PostTaskExec', name: 'acc-task-done' },
  { canonical: 'context.compact', native: 'PreCompact', name: 'acc-pre-compact' },
  // CLI V3 only. [chưa kiểm chứng] whether the IDE rejects triggers it does not know.
  { canonical: 'session.end', native: 'SessionEnd', name: 'acc-session-end' },
  { canonical: 'subagent.stop', native: 'SubagentStop', name: 'acc-subagent-stop' },
];

export const kiroHooks: HooksCapability = {
  format: 'kiro-v1',
  events: KIRO_EVENTS.map((event) => ({ canonical: event.canonical, native: event.native, timeout: event.timeout })),
  stdout: (native) => stdoutFor(adapterId, native),
  paths: { workspace: '.kiro/hooks/acc-telemetry.json', user: '.kiro/hooks/acc-telemetry.json' },
  normalize: normalizeKiro,
};

export interface HookRenderOptions {
  telemetry?: TelemetryHookOptions;
  scope?: 'workspace' | 'user';
}

const RESYNC_TRIGGER: Record<string, string> = { sessionStart: 'SessionStart' };

/** `.kiro/hooks/acc-resync.json` (re-sync) and `.kiro/hooks/acc-telemetry.json` (telemetry), spec-phase1 §10.3. */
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
  return files;
}
