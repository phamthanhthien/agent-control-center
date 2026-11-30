import type { ArtifactKind, ArtifactSwitch, SwitchChoice } from '@acc/core';
import type { AccDatabase } from '../client.js';

export type SwitchChoiceOrInherit = SwitchChoice | 'inherit';

export interface SwitchChange {
  kind: ArtifactKind;
  id: string;
  /** null is the global switch. */
  workspaceId: string | null;
  state: SwitchChoiceOrInherit;
}

export interface SwitchContext {
  source: 'cli' | 'api';
  machineId: string;
  now?: Date;
}

export interface SwitchChangeRow {
  kind: ArtifactKind;
  artifactId: string;
  workspaceId: string | null;
  fromState: SwitchChoiceOrInherit;
  toState: SwitchChoiceOrInherit;
  source: 'cli' | 'api';
  machineId: string;
  at: string;
}

interface SwitchRow {
  kind: string;
  artifact_id: string;
  workspace_id: string | null;
  state: string;
}

/** Every stored switch, orphans included. */
export function readSwitches(db: AccDatabase): ArtifactSwitch[] {
  const rows = db.$sqlite
    .prepare('SELECT kind, artifact_id, workspace_id, state FROM artifact_switches ORDER BY kind, artifact_id, workspace_id')
    .all() as unknown as SwitchRow[];
  return rows.map((row) => ({ kind: row.kind as ArtifactKind, artifactId: row.artifact_id, workspaceId: row.workspace_id, state: row.state as SwitchChoice }));
}

function current(db: AccDatabase, change: SwitchChange): SwitchChoiceOrInherit {
  const sql =
    change.workspaceId === null
      ? 'SELECT state FROM artifact_switches WHERE kind = ? AND artifact_id = ? AND workspace_id IS NULL'
      : 'SELECT state FROM artifact_switches WHERE kind = ? AND artifact_id = ? AND workspace_id = ?';
  const params = change.workspaceId === null ? [change.kind, change.id] : [change.kind, change.id, change.workspaceId];
  const row = db.$sqlite.prepare(sql).get(...params) as { state: string } | undefined;
  return row ? (row.state as SwitchChoice) : 'inherit';
}

function write(db: AccDatabase, change: SwitchChange, context: SwitchContext): boolean {
  const before = current(db, change);
  if (before === change.state) return false;
  const at = (context.now ?? new Date()).toISOString();
  const { kind, id, workspaceId, state } = change;
  if (state === 'inherit') {
    const sql =
      workspaceId === null
        ? 'DELETE FROM artifact_switches WHERE kind = ? AND artifact_id = ? AND workspace_id IS NULL'
        : 'DELETE FROM artifact_switches WHERE kind = ? AND artifact_id = ? AND workspace_id = ?';
    db.$sqlite.prepare(sql).run(...(workspaceId === null ? [kind, id] : [kind, id, workspaceId]));
  } else if (before === 'inherit') {
    db.$sqlite
      .prepare('INSERT INTO artifact_switches (kind, artifact_id, workspace_id, state, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(kind, id, workspaceId, state, at);
  } else {
    const sql =
      workspaceId === null
        ? 'UPDATE artifact_switches SET state = ?, updated_at = ? WHERE kind = ? AND artifact_id = ? AND workspace_id IS NULL'
        : 'UPDATE artifact_switches SET state = ?, updated_at = ? WHERE kind = ? AND artifact_id = ? AND workspace_id = ?';
    db.$sqlite.prepare(sql).run(...(workspaceId === null ? [state, at, kind, id] : [state, at, kind, id, workspaceId]));
  }
  db.$sqlite
    .prepare(
      'INSERT INTO artifact_switch_changes (kind, artifact_id, workspace_id, from_state, to_state, source, machine_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(kind, id, workspaceId, before, state, context.source, context.machineId, at);
  return true;
}

/**
 * Writes the whole batch in one transaction, history included. Any error rolls everything back.
 * Returns the changes that actually altered a stored state (no-ops are skipped and not logged).
 */
export function applySwitchBatch(db: AccDatabase, changes: readonly SwitchChange[], context: SwitchContext): SwitchChange[] {
  const applied: SwitchChange[] = [];
  db.$sqlite.exec('BEGIN IMMEDIATE');
  try {
    for (const change of changes) if (write(db, change, context)) applied.push(change);
    db.$sqlite.exec('COMMIT');
  } catch (error) {
    db.$sqlite.exec('ROLLBACK');
    throw error;
  }
  return applied;
}

export function setSwitch(db: AccDatabase, change: SwitchChange & { state: SwitchChoice }, context: SwitchContext): boolean {
  return applySwitchBatch(db, [change], context).length > 0;
}

/** "Inherit": delete the row. */
export function removeSwitch(db: AccDatabase, change: Omit<SwitchChange, 'state'>, context: SwitchContext): boolean {
  return applySwitchBatch(db, [{ ...change, state: 'inherit' }], context).length > 0;
}

export function listSwitchChanges(db: AccDatabase, options: { limit?: number } = {}): SwitchChangeRow[] {
  const rows = db.$sqlite
    .prepare(
      'SELECT kind, artifact_id, workspace_id, from_state, to_state, source, machine_id, at FROM artifact_switch_changes ORDER BY at DESC, id DESC LIMIT ?'
    )
    .all(options.limit ?? 50) as unknown as {
    kind: string;
    artifact_id: string;
    workspace_id: string | null;
    from_state: string;
    to_state: string;
    source: string;
    machine_id: string;
    at: string;
  }[];
  return rows.map((row) => ({
    kind: row.kind as ArtifactKind,
    artifactId: row.artifact_id,
    workspaceId: row.workspace_id,
    fromState: row.from_state as SwitchChoiceOrInherit,
    toState: row.to_state as SwitchChoiceOrInherit,
    source: row.source as 'cli' | 'api',
    machineId: row.machine_id,
    at: row.at,
  }));
}
