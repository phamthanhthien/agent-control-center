import { describe, expect, it } from 'vitest';
import { isLive, isWorking, statusLabel, statusTone } from './session-status';

describe('session status', () => {
  it('names the host state first, then the row status', () => {
    expect(statusLabel({ hostState: 'waiting_permission', status: 'running', turnOpen: true })).toBe('acp_st_waiting');
    expect(statusLabel({ hostState: 'idle', status: 'running', turnOpen: false })).toBe('acp_st_ready');
    expect(statusLabel({ hostState: null, status: 'ended', turnOpen: false })).toBe('acp_st_ended');
    expect(statusLabel({ hostState: null, status: 'running', turnOpen: true })).toBe('acp_st_working');
  });

  it('picks a tone per status', () => {
    expect(statusTone('waiting_permission')).toBe('running');
    expect(statusTone('idle')).toBe('synced');
    expect(statusTone('error')).toBe('error');
    expect(statusTone('ended')).toBe('disabled');
  });

  it('says whether a session takes messages and whether a turn runs', () => {
    expect(isLive({ status: 'running', hostState: 'idle' })).toBe(true);
    expect(isLive({ status: 'ended', hostState: null })).toBe(false);
    expect(isLive({ status: 'running', hostState: 'stopped' })).toBe(false);
    expect(isWorking({ hostState: null, turnOpen: true })).toBe(true);
    expect(isWorking({ hostState: 'idle', turnOpen: true })).toBe(false);
  });
});
