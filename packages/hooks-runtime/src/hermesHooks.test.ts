import { describe, expect, it } from 'vitest';
import { HERMES_HOOK_EVENTS, hermesHookCommand, hermesToken, isHermesAccCommand, renderHermesHooksBody } from './hermesHooks.js';

/** Hermes splits the command with `shlex.split` (POSIX) or a quote-stripping `shlex.split(posix=False)` (Windows). */
function posixSplit(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  for (let match = re.exec(line); match; match = re.exec(line)) out.push(match[1] ?? match[2] ?? '');
  return out;
}

describe('Hermes hook command', () => {
  it("leaves plain tokens bare and uses forward slashes, so a Windows path survives Hermes' splitter", () => {
    expect(hermesToken('node')).toBe('node');
    expect(hermesToken('/Users/me/.acc/bin/acc-hook.mjs')).toBe('/Users/me/.acc/bin/acc-hook.mjs');
    expect(hermesToken('C:\\Users\\me\\.acc\\bin\\acc-hook.mjs')).toBe('C:/Users/me/.acc/bin/acc-hook.mjs');
    expect(hermesToken('C:\\Program Files\\nodejs\\node.exe')).toBe('"C:/Program Files/nodejs/node.exe"');
    expect(hermesToken('C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\acc\\bin\\acc-hook.mjs')).toBe(
      '"C:/Users/RUNNER~1/AppData/Local/Temp/acc/bin/acc-hook.mjs"'
    );
    expect(hermesToken('/Users/my name/.acc/x.mjs')).toBe('"/Users/my name/.acc/x.mjs"');
  });

  it('refuses a path with a character no quoting survives on both platforms', () => {
    for (const bad of ['/tmp/a"b', "/tmp/a'b", '/tmp/a$b', '/tmp/a`b', '/tmp/a\nb']) expect(() => hermesToken(bad)).toThrow(/Cannot write/);
  });

  it('is `node <shim> hermes <event>` and splits back into exactly those four arguments', () => {
    const command = hermesHookCommand('C:\\Program Files\\nodejs\\node.exe', 'C:\\Users\\a b\\.acc\\bin\\acc-hook.mjs', 'post_tool_call');
    expect(posixSplit(command)).toEqual(['C:/Program Files/nodejs/node.exe', 'C:/Users/a b/.acc/bin/acc-hook.mjs', 'hermes', 'post_tool_call']);
    expect(isHermesAccCommand(command)).toBe(true);
    expect(isHermesAccCommand('node /x/other.mjs hermes post_tool_call')).toBe(false);
    expect(isHermesAccCommand(hermesHookCommand('node', '/h/.acc/bin/acc-hook.mjs', 'pre_llm_call'))).toBe(true);
  });

  it('uses observer events only, each with a short timeout (Hermes waits for the command)', () => {
    const names = HERMES_HOOK_EVENTS.map((event) => event.native);
    expect(names).toEqual(['on_session_start', 'pre_llm_call', 'post_tool_call', 'post_llm_call', 'subagent_stop', 'post_compaction', 'on_session_finalize']);
    expect(names).not.toContain('pre_tool_call');
    for (const event of HERMES_HOOK_EVENTS) expect(event.timeout).toBeLessThanOrEqual(5);
    const body = renderHermesHooksBody('node', '/h/.acc/bin/acc-hook.mjs');
    for (const name of names) expect(body).toContain(`${name}:\n  - command: "node /h/.acc/bin/acc-hook.mjs hermes ${name}"\n    timeout: 5`);
    expect(body).not.toContain('fail_closed');
    expect(body).not.toContain('matcher');
  });
});
