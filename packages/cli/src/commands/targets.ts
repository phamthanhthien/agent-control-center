import { readFileSync, realpathSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from '@acc/core';
import { readMachine, resolveAccRoot, writeMachine } from './engine.js';
import { DETECTABLE_TARGETS } from './tool-detect.js';
import { assertWorkspaceId } from './guard.js';

export interface TargetState {
  id: string;
  use: string;
  enabled: boolean;
}

export function listTargets(start: string): TargetState[] {
  const root = resolveAccRoot(start);
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  return config.targets.map((target) => ({ id: target.id, use: target.use, enabled: target.enabled }));
}

export function setTargetEnabled(start: string, id: string, enabled: boolean): void {
  const targetId = assertWorkspaceId(id);
  const root = resolveAccRoot(start);
  const file = realpathSync(path.join(root, 'acc.config.yaml'));
  if (path.basename(file) !== 'acc.config.yaml') throw new Error('Refusing to edit a file that is not acc.config.yaml');
  const text = readFileSync(file, 'utf8');
  const pattern = new RegExp(`(id:\\s*${targetId}\\b[^\\n]*?\\benabled:\\s*)(true|false)`);
  if (!pattern.test(text)) throw new Error(`Target ${targetId} was not found in acc.config.yaml`);
  const next = text.replace(pattern, `$1${enabled}`);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.acc-tmp`;
  writeFileSync(temporary, next);
  renameSync(temporary, file);
  // A tool the machine was set up without stays off until someone enables it, so enabling it adds it to the machine's list.
  const machine = readMachine();
  if (enabled && machine?.targets && (DETECTABLE_TARGETS as readonly string[]).includes(targetId) && !machine.targets.includes(targetId))
    writeMachine({ ...machine, targets: [...machine.targets, targetId] });
}
