/**
 * The Hermes Agent shell hooks ACC installs, and the command line each one runs. Not part of the hot path: this is what
 * `acc hooks install --target hermes` renders into the `hooks:` block of `<hermes home>/config.yaml`.
 *
 * Event names are Hermes plugin-hook names (`VALID_HOOKS` in hermes_cli/plugins.py). Only observer events are used, never
 * `pre_tool_call`, so a failing ACC hook can never block a tool call or a turn. Sources:
 * https://hermes-agent.nousresearch.com/docs/user-guide/features/hooks (config shape, wire protocol, consent model) and
 * `agent/shell_hooks.py` of https://github.com/NousResearch/hermes-agent (`split_command_line`, `_parse_hooks`).
 */

export interface HermesHookEvent {
  /** Hermes event name, also the second argument of the hook script. */
  native: string;
  /** What ACC records it as (see hot/hermes.ts). */
  canonical: string;
  /** Seconds. Hermes defaults to 60 and waits for the command, so keep it short. */
  timeout: number;
}

export const HERMES_HOOK_EVENTS: readonly HermesHookEvent[] = [
  { native: 'on_session_start', canonical: 'session.start', timeout: 5 },
  { native: 'pre_llm_call', canonical: 'turn.start', timeout: 5 },
  { native: 'post_tool_call', canonical: 'tool.call', timeout: 5 },
  { native: 'post_llm_call', canonical: 'turn.stop', timeout: 5 },
  { native: 'subagent_stop', canonical: 'subagent.stop', timeout: 5 },
  { native: 'post_compaction', canonical: 'context.compact', timeout: 5 },
  { native: 'on_session_finalize', canonical: 'session.end', timeout: 5 },
];

/** Label of the `# >>> label` markers of the hooks region, different from the MCP region of the same file. */
export const HERMES_HOOKS_REGION_LABEL = 'acc-hermes-hooks';

/**
 * One token of the command. Hermes splits the line with `shlex.split` on macOS and Linux and with a quote-stripping variant
 * of `shlex.split(posix=False)` on Windows, which keeps backslashes. So paths are written with forward slashes (Windows
 * accepts them), and a token that needs quotes gets double quotes. A character that no quoting survives on both is refused.
 */
export function hermesToken(value: string): string {
  const posix = value.replace(/\\/g, '/');
  if (/^[\w@%+=:,./-]+$/.test(posix)) return posix;
  if (/["'`$\n\r]/.test(posix)) throw new Error(`Cannot write "${value}" into a Hermes hook command: it has a quote, $, backtick or newline`);
  return `"${posix}"`;
}

/** `node <acc-hook.mjs> hermes <event>`. Hermes runs it without a shell, so there is no `&` prefix and no PowerShell syntax. */
export function hermesHookCommand(node: string, shim: string, native: string): string {
  return [node, shim, 'hermes', native].map(hermesToken).join(' ');
}

/** The entries of the hooks region, written as if `hooks:` were at the top. */
export function renderHermesHooksBody(node: string, shim: string): string {
  return HERMES_HOOK_EVENTS.map((event) =>
    [`${event.native}:`, `  - command: ${JSON.stringify(hermesHookCommand(node, shim, event.native))}`, `    timeout: ${event.timeout}`].join('\n')
  ).join('\n');
}

/** True for a hook command ACC wrote for Hermes. */
export function isHermesAccCommand(command: string): boolean {
  return /acc-hook\.mjs["']?\s+hermes\s/.test(command);
}
