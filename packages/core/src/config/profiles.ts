import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { loadConfig } from './load.js';

/** One profile as the user wrote it (tags, skills, mcp, speckit ...). Profiles are display-only: `acc sync` ignores them. */
export type ProfileMap = Record<string, Record<string, unknown>>;

function asProfiles(value: unknown): ProfileMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: ProfileMap = {};
  for (const [id, body] of Object.entries(value as Record<string, unknown>)) {
    if (!id) continue;
    result[id] = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  }
  return result;
}

/** Path of `<ACC_HOME>/machine.yaml`, the file that holds the personal `profiles:` block. */
export function machineFilePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.ACC_HOME ?? path.join(homedir(), '.acc'), 'machine.yaml');
}

/** The `profiles:` block of `<ACC_HOME>/machine.yaml`. Missing or unreadable file means no profiles. */
export function machineProfiles(env: NodeJS.ProcessEnv = process.env): ProfileMap {
  try {
    const file = machineFilePath(env);
    if (!existsSync(file)) return {};
    const raw = parseYaml(readFileSync(file, 'utf8')) as { profiles?: unknown } | null;
    return asProfiles(raw?.profiles);
  } catch {
    return {};
  }
}

/** The `gateway:` block of `<ACC_HOME>/machine.yaml`: limits of the tool gateway. A value that is not a positive whole number is ignored. */
export interface MachineGatewaySettings {
  /** Largest tool result `call_tool` returns, in bytes (default 24 KB in the MCP package). */
  maxResultBytes?: number;
}

export function machineGatewaySettings(env: NodeJS.ProcessEnv = process.env): MachineGatewaySettings {
  try {
    const file = machineFilePath(env);
    if (!existsSync(file)) return {};
    const raw = parseYaml(readFileSync(file, 'utf8')) as { gateway?: { maxResultBytes?: unknown } | null } | null;
    const value = raw?.gateway?.maxResultBytes;
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? { maxResultBytes: value } : {};
  } catch {
    return {};
  }
}

/** Personal profiles win over the ones in the root `acc.config.yaml`, per profile id (no field merge). */
export function mergeProfiles(fromConfig: unknown, personal: ProfileMap): ProfileMap {
  return { ...asProfiles(fromConfig), ...personal };
}

/**
 * The profiles every reader (`root` is the folder with `acc.config.yaml`) (CLI, MCP, web) sees: `profiles:` of the root `acc.config.yaml` (clone users) overridden per id
 * by `profiles:` of `<ACC_HOME>/machine.yaml`. Zero profiles is a normal result.
 */
export function loadProfiles(root: string, env: NodeJS.ProcessEnv = process.env): ProfileMap {
  let fromConfig: unknown;
  try {
    fromConfig = loadConfig(path.join(root, 'acc.config.yaml')).profiles;
  } catch {
    fromConfig = undefined;
  }
  return mergeProfiles(fromConfig, machineProfiles(env));
}

/** One line for each workspace whose `profile_id` is not a known profile. Workspaces without a profile are fine. */
export function unknownProfileWarnings(workspaces: { id: string; profileId?: string | null }[], profiles: ProfileMap): string[] {
  const known = new Set(Object.keys(profiles));
  return workspaces
    .filter((workspace) => workspace.profileId && !known.has(workspace.profileId))
    .map(
      (workspace) =>
        `workspace ${workspace.id} uses profile ${workspace.profileId}, which is not configured. Profiles live in the profiles: block of ${machineFilePath()} (or of acc.config.yaml)`
    );
}
