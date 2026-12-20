import type { AccDatabase } from '../client.js';
import type { LoadKind } from './store.js';
import type { GatewayMode } from '@acc/core';
export interface GatewayState {
  mode: GatewayMode;
  stubs: boolean;
  choices: Record<string, 'on-demand' | 'pinned'>;
}
export function gatewayState(db: AccDatabase, id: string): GatewayState {
  const row = db.$sqlite.prepare('SELECT gateway_mode,gateway_stubs FROM workspaces WHERE id=?').get(id) as
    { gateway_mode: GatewayMode; gateway_stubs: number } | undefined;
  const rows = db.$sqlite.prepare('SELECT kind,artifact_id,mode FROM workspace_load_overrides WHERE workspace_id=?').all(id) as {
    kind: LoadKind;
    artifact_id: string;
    mode: 'pinned' | 'on-demand';
  }[];
  return {
    mode: row?.gateway_mode ?? 'off',
    stubs: row?.gateway_stubs !== 0,
    choices: Object.fromEntries(rows.map((r) => [r.kind + ':' + r.artifact_id, r.mode])),
  };
}
