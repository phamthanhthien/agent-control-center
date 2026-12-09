import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { keepOptions, readWorkspaceProjectOnly, type KeepOption } from '@acc/cli';
import type { ProjectOnlySetting } from '@acc/core';

export interface ProjectOnlyView {
  setting: ProjectOnlySetting;
  /** Global items the picker lists. */
  options: KeepOption[];
}

/** The mode and the picker of one workspace. A workspace the registry cannot be read for gets an empty picker. */
export function readProjectOnlyView(workspaceId: string): ProjectOnlyView {
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  if (!existsSync(file)) return { setting: { on: false, keep: [] }, options: [] };
  const setting = readWorkspaceProjectOnly(workspaceId);
  try {
    return { setting, options: keepOptions(workspaceId) };
  } catch {
    return { setting, options: [] };
  }
}
