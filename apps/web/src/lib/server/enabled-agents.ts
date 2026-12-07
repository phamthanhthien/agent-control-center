import 'server-only';
import path from 'node:path';
import { resolveAccRoot } from '@acc/cli';
import { loadConfig } from '@acc/core';
import { enabledAgentIds, enabledTargetIds } from '@/lib/agents';

/** Ids of the targets switched on in `acc.config.yaml` (`agents-md` included). Empty when the config cannot be read. */
export function readEnabledTargets(): string[] {
  try {
    const config = loadConfig(path.join(resolveAccRoot(process.cwd()), 'acc.config.yaml'));
    return config.targets.filter((target) => target.enabled).map((target) => target.id);
  } catch {
    return [];
  }
}

/** The AI tools that are switched on, in listing order. The one answer every server component uses. */
export function readEnabledAgents(): string[] {
  return enabledAgentIds(readEnabledTargets());
}

/** The adapters that are switched on, `agents-md` included, in listing order. What the shell hands to client components. */
export function readEnabledTargetIds(): string[] {
  return enabledTargetIds(readEnabledTargets());
}
