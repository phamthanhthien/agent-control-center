import { describe, expect, it } from 'vitest';
import { hooksFileEntryCount, isAccHookCommand, mergeHooksFile, removeAccHooks } from '../index.js';

const acc = (native: string) => ({ command: `node "/h/.acc/bin/acc-hook.mjs" cursor ${native}` });

describe('hook file helpers', () => {
  it('recognises ACC commands', () => {
    expect(isAccHookCommand('node "/h/.acc/bin/acc-hook.mjs" cursor stop')).toBe(true);
    expect(isAccHookCommand('node "/x/dist/resync.js" cursor')).toBe(true);
    expect(isAccHookCommand('./my-hook.sh')).toBe(false);
  });

  it('removes only the kinds the fragment carries, so `acc sync` keeps telemetry entries', () => {
    const withBoth = mergeHooksFile('', 'cursor-v1', { hooks: { sessionStart: [{ command: 'node "/x/resync.js" cursor' }, acc('sessionStart')] } });
    const resyncOnly = mergeHooksFile(withBoth, 'cursor-v1', { hooks: { sessionStart: [{ command: 'node "/x/resync.js" cursor' }] } });
    expect(hooksFileEntryCount(resyncOnly, 'cursor-v1', ['telemetry'])).toBe(1);
    expect(hooksFileEntryCount(resyncOnly, 'cursor-v1', ['resync'])).toBe(1);
  });

  it('removes Claude entries from shared matcher groups and drops groups that become empty', () => {
    const file = JSON.stringify({
      hooks: {
        Stop: [
          {
            hooks: [
              { type: 'command', command: 'mine' },
              { type: 'command', command: 'node', args: ['/h/.acc/bin/acc-hook.mjs', 'claude-code', 'Stop'] },
            ],
          },
          { hooks: [{ type: 'command', command: 'node', args: ['/h/.acc/bin/acc-hook.mjs', 'claude-code', 'Stop'] }] },
        ],
        SessionEnd: [{ hooks: [{ type: 'command', command: 'node', args: ['/h/.acc/bin/acc-hook.mjs', 'claude-code', 'SessionEnd'] }] }],
      },
    });
    expect(hooksFileEntryCount(file, 'claude-settings')).toBe(3);
    const stripped = JSON.parse(removeAccHooks(file, 'claude-settings')!) as { hooks: Record<string, unknown> };
    expect(stripped.hooks).toEqual({ Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] });
  });

  it('returns null when only ACC content is left', () => {
    const merged = mergeHooksFile('', 'kiro-v1', {
      hooks: [{ name: 'acc-stop', trigger: 'Stop', action: { type: 'command', command: 'node "/h/.acc/bin/acc-hook.mjs" kiro Stop' } }],
    });
    expect(removeAccHooks(merged, 'kiro-v1')).toBeNull();
    const mixed = mergeHooksFile(
      '{"version":"v1","hooks":[{"name":"mine","trigger":"Stop","action":{"type":"command","command":"x"}}]}',
      'kiro-v1',
      JSON.parse(merged)
    );
    expect((JSON.parse(removeAccHooks(mixed, 'kiro-v1')!) as { hooks: unknown[] }).hooks).toHaveLength(1);
  });
});
