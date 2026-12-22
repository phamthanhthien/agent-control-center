import { existsSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { openDatabase, closeDatabase, gatewayState, type GatewayState } from '@acc/db';
import { resolveDelivery, type DeliveryInput } from '@acc/core';
export function workspaceDelivery(id: string | undefined) {
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  let state: GatewayState = { mode: 'off', stubs: true, choices: {} };
  if (id && existsSync(file)) {
    const db = openDatabase(file);
    try {
      state = gatewayState(db, id);
    } finally {
      closeDatabase(db);
    }
  }
  return (input: DeliveryInput) => resolveDelivery(input, state.mode, state.choices[input.kind + ':' + input.id]);
}
