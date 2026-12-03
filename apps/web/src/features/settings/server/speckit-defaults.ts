import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { FLOW_CORE_STEPS, type FlowCoreStep } from '@acc/core';
import { closeDatabase, openDatabase, readFlowDefaults } from '@acc/db';

export interface FlowDefaultRow {
  step: FlowCoreStep;
  enabled: boolean;
  /** False when nothing is stored, so the step is on by default. */
  stored: boolean;
}

/** ACC's default switch of each core Spec Kit step (Settings › Spec Kit flow). */
export function readFlowDefaultRows(): FlowDefaultRow[] {
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  let defaults: Record<string, 'on' | 'off'> = {};
  if (existsSync(file)) {
    const db = openDatabase(file);
    try {
      defaults = readFlowDefaults(db);
    } finally {
      closeDatabase(db);
    }
  }
  return FLOW_CORE_STEPS.map((step) => ({ step, enabled: defaults[step] !== 'off', stored: step in defaults }));
}
