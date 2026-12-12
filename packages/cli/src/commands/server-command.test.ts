import { describe, expect, it } from 'vitest';
import { appVersion, DEFAULT_IDLE_EXIT_MINUTES, parseServerArgs } from './server-command.js';

describe('acc server arguments', () => {
  it('defaults to status with the default idle exit', () => {
    expect(parseServerArgs([])).toEqual({ sub: 'status', idleExitMinutes: DEFAULT_IDLE_EXIT_MINUTES });
  });
  it('parses --idle-exit and rejects bad values and unknown options', () => {
    expect(parseServerArgs(['start', '--idle-exit', '0'])).toEqual({ sub: 'start', idleExitMinutes: 0 });
    expect(parseServerArgs(['run', '--idle-exit=2.5']).idleExitMinutes).toBe(2.5);
    expect(() => parseServerArgs(['start', '--idle-exit', '-1'])).toThrow(/minutes/);
    expect(() => parseServerArgs(['start', '--port', '1'])).toThrow(/Unknown option/);
  });
  it('reads the package version', () => {
    expect(appVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
