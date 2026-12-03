import { describe, expect, it } from 'vitest';
import { readableStartError } from './errors';

describe('readableStartError', () => {
  it('replaces the raw UNIQUE constraint text with a sentence', () => {
    const message = readableStartError(new Error('UNIQUE constraint failed: agent_sessions.target_id, agent_sessions.machine_id, agent_sessions.native_id'));
    expect(message).not.toMatch(/UNIQUE|agent_sessions/);
    expect(message).toMatch(/already recorded/);
  });

  it('names a busy database and hides other database errors', () => {
    expect(readableStartError(new Error('database is locked'))).toMatch(/busy/);
    expect(readableStartError(new Error('SQLITE_ERROR: no such table: x'))).not.toMatch(/SQLITE|no such table/);
  });

  it('keeps an ordinary message and uses the fallback for an empty one', () => {
    expect(readableStartError(new Error('Kiro is not installed'))).toBe('Kiro is not installed');
    expect(readableStartError(new Error(''))).toBe('Could not start the session');
    expect(readableStartError(undefined, 'x')).toBe('x');
  });
});
