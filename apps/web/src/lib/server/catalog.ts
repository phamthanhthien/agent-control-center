import 'server-only';
import { loadConfig, loadRegistry, ruleAppliesTo, type CanonicalRule, type CanonicalSkill } from '@acc/core';
import { resolveAccRoot, listTargets, type TargetState } from '@acc/cli';
import path from 'node:path';
import { measureCatalogRead } from './catalog-measurement';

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

export function appliedTargets(rule: CanonicalRule, targets: TargetState[]): string[] {
  return targets.filter((target) => target.enabled && ruleAppliesTo(rule, target.id)).map((target) => target.id);
}

export function skillTargets(skill: CanonicalSkill, targets: TargetState[]): string[] {
  return targets
    .filter((target) => target.enabled)
    .filter((target) => (skill.targets.include.includes('*') || skill.targets.include.includes(target.id)) && !skill.targets.exclude.includes(target.id))
    .map((target) => target.id);
}
