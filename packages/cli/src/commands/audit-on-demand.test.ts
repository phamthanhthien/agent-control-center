import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * "Load on demand" of the Audit view hands the change to the budget service, which has its own tests against real syncs
 * (budget/budget.test.ts). Here only the hand-over is checked, so the service is replaced.
 */
const apply = vi.hoisted(() => vi.fn());
vi.mock('../budget/service.js', () => ({ applyBudgetChange: apply }));

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { createAuditServices } from './audit-data.js';

let temp = '';

beforeEach(() => {
  apply.mockReset();
  temp = mkdtempSync(path.join(tmpdir(), 'acc-audit-od-'));
  mkdirSync(path.join(temp, 'registry'), { recursive: true });
  writeFileSync(
    path.join(temp, 'acc.config.yaml'),
    'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n'
  );
});

afterEach(() => {
  rmSync(temp, { recursive: true, force: true });
});

describe('load on demand', () => {
  it('asks the budget service to load the rule on demand in the workspace and passes its message on', async () => {
    apply.mockResolvedValue({ report: {}, message: 'rule line-endings now loads on demand.' });
    const services = createAuditServices(path.join(temp, 'home'), () => temp);
    expect(await services.onDemand('line-endings', 'alpha')).toEqual({ ok: true, message: 'rule line-endings now loads on demand.' });
    expect(apply).toHaveBeenCalledWith('alpha', { action: 'on-demand', kind: 'rule', id: 'line-endings' }, { accRoot: temp });
  });

  it('says why when the budget service refuses', async () => {
    apply.mockRejectedValue(new Error('rule line-endings cannot be changed here (locked, or owned by another tool)'));
    const services = createAuditServices(path.join(temp, 'home'), () => temp);
    expect(await services.onDemand('line-endings', 'alpha')).toEqual({
      ok: false,
      message: 'rule line-endings cannot be changed here (locked, or owned by another tool)',
    });
  });
});
