import 'server-only';
import { loadConfig, loadRegistry, ruleAppliesTo, type CanonicalRule, type CanonicalSkill } from '@acc/core';
import { resolveAccRoot, listTargets, type TargetState } from '@acc/cli';
import path from 'node:path';
import { buildCatalogReport, type CatalogReport } from '@acc/server/reads';
import { measureCatalogRead } from './catalog-measurement';
import { readViaServer } from './read-mode';

export function accRoot(): string {
  return resolveAccRoot(process.cwd());
}

export function readCatalog() {
  return measureCatalogRead((stage) => {
    const root = accRoot();
    const registry = stage('registryMs', () => loadRegistry(root));
    const config = stage('configMs', () => loadConfig(path.join(root, 'acc.config.yaml')));
    const targets = stage('targetsMs', () => listTargets(root));
    return { root, registry, config, targets };
  });
}

/**
 * Registry and config facts for the pages that only show names, counts and switches. In server mode the local
 * server answers from its generation cache, so the request does not scan the registry; otherwise (or when the
 * server does not answer) this process reads it. Throws when no registry is reachable, as readCatalog does.
 */
export async function readCatalogView(): Promise<CatalogReport> {
  const served = await readViaServer<CatalogReport>((client) => client.api.v1.catalog.$get());
  if (served) return served;
  const { root, registry, config } = readCatalog();
  return buildCatalogReport(root, registry, config);
}

export function appliedTargets(rule: CanonicalRule, targets: TargetState[]): string[] {
  return targets.filter((target) => target.enabled && ruleAppliesTo(rule, target.id)).map((target) => target.id);
}

export function skillTargets(skill: CanonicalSkill, targets: TargetState[]): string[] {
  return targets
    .filter((target) => target.enabled)
    .filter((target) => (skill.targets.include.includes('*') || skill.targets.include.includes(target.id)) && !skill.targets.exclude.includes(target.id))
    .map((target) => target.id);
}
