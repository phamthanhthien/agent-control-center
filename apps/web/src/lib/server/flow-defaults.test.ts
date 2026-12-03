import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { closeDatabase, openDatabase, readFlowDefaults } from '@acc/db';
import { setFlowDefaultSwitch } from './actions';

function readFlowDefaultRows() {
  const db = openDatabase(path.join(process.env.ACC_HOME!, 'acc.db'));
  try {
    const stored = readFlowDefaults(db);
    return ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge'].map((step) => ({ step, enabled: stored[step] !== 'off', stored: step in stored }));
  } finally {
    closeDatabase(db);
  }
}

const saved = process.env.ACC_HOME;
beforeEach(() => {
  hostHeader.value = '127.0.0.1:3456';
  process.env.ACC_HOME = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-flow-settings-')));
});
afterEach(() => {
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
});

describe('Spec Kit flow defaults', () => {
  it('lists the six core steps, all on, when nothing is stored', () => {
    expect(readFlowDefaultRows().map((row) => [row.step, row.enabled, row.stored])).toEqual([
      ['specify', true, false],
      ['clarify', true, false],
      ['plan', true, false],
      ['tasks', true, false],
      ['implement', true, false],
      ['converge', true, false],
    ]);
  });

  it('stores a default and reads it back', async () => {
    expect(await setFlowDefaultSwitch({ step: 'clarify', enabled: false })).toMatchObject({ ok: true });
    expect(readFlowDefaultRows().find((row) => row.step === 'clarify')).toEqual({ step: 'clarify', enabled: false, stored: true });
    await setFlowDefaultSwitch({ step: 'clarify', enabled: true });
    expect(readFlowDefaultRows().find((row) => row.step === 'clarify')).toEqual({ step: 'clarify', enabled: true, stored: true });
  });

  it('refuses a step that is not one of the six, and a non-local request', async () => {
    expect((await setFlowDefaultSwitch({ step: 'review', enabled: false })).message).toBe('The request is not valid');
    hostHeader.value = 'evil.example.com';
    expect(await setFlowDefaultSwitch({ step: 'plan', enabled: false })).toMatchObject({ ok: false, message: expect.stringContaining('127.0.0.1') });
  });
});
