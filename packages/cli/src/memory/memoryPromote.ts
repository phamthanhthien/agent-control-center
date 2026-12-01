import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseRule, parseSkill } from '@acc/core';
import {
  MemoryError,
  assertPromotable,
  getMemory,
  recordPromotion,
  resolveMemoryId,
  type AccDatabase,
  type MemoryRow,
  type PromotionKind,
  type PromotionRow,
} from '@acc/db';
import { resolveAccRoot } from '../commands/engine.js';

/*
 * Promote a memory to an ACC rule or skill draft (docs/spec-memory.md §8.6). The draft is written the way `acc rule new` and
 * `acc skill new` write theirs (same folders, same parser check) but it starts switched off (`enabled: false`) and a person
 * turns it on. The text of the memory is the body; a comment line names the memory it came from.
 */

export interface PromoteResult {
  kind: PromotionKind;
  id: string;
  path: string;
  promotion: PromotionRow;
}

const STOP = new Set(['the', 'a', 'an', 'to', 'of', 'for', 'and', 'or', 'in', 'on', 'is', 'are', 'be', 'we', 'use', 'always', 'with', 'that', 'it']);

/** Short kebab-case id from the memory text: its first meaningful words. */
export function draftId(text: string): string {
  const folded = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  const words = (folded.match(/[a-z0-9]+/g) ?? []).filter((word) => !STOP.has(word));
  const id = words.slice(0, 5).join('-').slice(0, 48).replace(/-+$/, '');
  return id || 'memory-draft';
}

function title(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const cut = line.length > 70 ? `${line.slice(0, 69)}…` : line;
  return cut.replace(/"/g, "'");
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function freeId(root: string, kind: PromotionKind, base: string): string {
  const file = (id: string) =>
    kind === 'rule' ? path.join(root, 'registry', 'rules', 'base', `${id}.md`) : path.join(root, 'registry', 'skills', id, 'SKILL.md');
  let id = base;
  for (let n = 2; existsSync(file(id)); n += 1) id = `${base}-${n}`.slice(0, 60);
  return id;
}

function yamlText(value: string): string {
  return JSON.stringify(value);
}

function ruleBody(memory: MemoryRow, id: string): string {
  return `---
id: ${id}
title: ${yamlText(title(memory.text))}
description: ${yamlText(`Promoted from a ${memory.type} memory. Review the wording, then turn it on.`)}
activation: manual
enabled: false
tags: [memory]
scope: workspace
priority: 50
---
${oneLine(memory.text)}

<!-- Promoted from memory ${memory.id}. -->
`;
}

function skillBody(memory: MemoryRow, id: string): string {
  return `---
name: ${id}
description: ${yamlText(oneLine(memory.text).slice(0, 200))}
tags: [memory]
invocation: manual
enabled: false
---
# ${title(memory.text)}

${oneLine(memory.text)}

<!-- Promoted from memory ${memory.id}. -->
`;
}

/**
 * Write the draft and link it to the memory. `root` is the ACC registry root (the folder with `registry/`). The memory has to
 * be active and a convention, decision or lesson. Nothing is switched on and nothing is synced.
 */
export function promoteMemory(
  db: AccDatabase,
  idOrPrefix: string,
  kind: PromotionKind,
  options: { root?: string; start?: string; id?: string } = {}
): PromoteResult {
  const memoryId = resolveMemoryId(db, idOrPrefix);
  const memory = getMemory(db, memoryId);
  if (!memory) throw new MemoryError('not_found', `No memory ${idOrPrefix}.`);
  assertPromotable(db, memory);
  const root = options.root ?? resolveAccRoot(options.start ?? process.cwd());
  const base = options.id ?? draftId(memory.text);
  const id = freeId(root, kind, base);
  const relative = kind === 'rule' ? `registry/rules/base/${id}.md` : `registry/skills/${id}/SKILL.md`;
  const body = kind === 'rule' ? ruleBody(memory, id) : skillBody(memory, id);
  if (kind === 'rule') parseRule(body, relative);
  else parseSkill(body, relative);
  const file = path.join(/* turbopackIgnore: true */ root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body, { flag: 'wx' });
  try {
    const promotion = recordPromotion(db, memoryId, { kind, artifactId: id, artifactPath: relative });
    return { kind, id, path: relative, promotion };
  } catch (error) {
    // The memory changed under us: do not leave a draft nothing points to.
    rmSync(file, { force: true });
    throw error;
  }
}
