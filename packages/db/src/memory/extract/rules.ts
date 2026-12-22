import { replacePrivateBlocks, type ProjectProfileAuto } from '@acc/core';
import { MEMORY_TEXT_MAX, type MemoryMethod, type MemoryScope, type MemoryType } from '../types.js';
import type { Action, SessionSlice } from './slice.js';

/*
 * Rule tier: no LLM, always on. Three things are read from a session:
 *  - a fix with evidence: a command failed, files were edited, the same command passed;
 *  - an explicit "ghi nhớ …" or "remember …" in a prompt;
 *  - facts from the repo's code and config (the project profile).
 */

/** A memory waiting to be stored. `evidence` says why it may skip the review queue (spec §5.1). */
export interface Candidate {
  text: string;
  type: MemoryType;
  scope: MemoryScope;
  workspace: string;
  method: MemoryMethod;
  confidence?: number;
  /** Where in the session it came from. Absent for facts read from code. */
  source?: { sessionId: string; turnIndex: number | null; eventId: string | null; method: string };
  entities: string[];
  /** `fix`: the pass/fail pair. `code`: read from config. `explicit`: the person or the agent said so. `none`: inferred. */
  evidence: 'fix' | 'code' | 'explicit' | 'none';
}

const QUOTE_MAX = 90;

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/* ------------------------------------------------------------------ fixes */

/** An absolute path of this machine (home folder, temp folder, drive letter) tells nothing to another session. */
const MACHINE_PATH = /(?:^|[\s"'=(])(?:\/(?:Users|home|private|var|tmp|opt)\/|[A-Za-z]:\\)/;
/** Files outside the repo are stored as `<outside>/…`; they are not part of the project. */
const OUTSIDE = /^<outside>/;

/** The same command, compared by its normalised text. */
function sameCommand(a: string, b: string): boolean {
  return a === b;
}

/**
 * A command that failed, then one or more edits, then the same command passing. Edits between the two runs are the fix.
 * A command that failed and passed with no edit in between (a flaky run, an environment change) is not a fix.
 */
export function detectFixes(slice: SessionSlice): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const actions = slice.actions;
  for (let i = 0; i < actions.length; i += 1) {
    const failed = actions[i]!;
    if (failed.kind !== 'shell' || failed.ok !== false) continue;
    // A stopped command or one tied to this machine's paths is noise, not knowledge.
    if (failed.interrupted || MACHINE_PATH.test(failed.display)) continue;
    const edits: string[] = [];
    for (let j = i + 1; j < actions.length; j += 1) {
      const step = actions[j]!;
      if (step.kind === 'edit') {
        if (!OUTSIDE.test(step.path) && !edits.includes(step.path)) edits.push(step.path);
      } else if (step.kind === 'shell' && sameCommand(step.key, failed.key)) {
        if (step.ok === false) {
          // Still failing: the later failure starts its own attempt.
          break;
        }
        if (step.ok === true && edits.length > 0) {
          const key = `${failed.key}|${edits.slice().sort().join(',')}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push(fixCandidate(slice, failed, step, edits));
          }
        }
        break;
      }
    }
  }
  return out;
}

function fixCandidate(slice: SessionSlice, failed: Extract<Action, { kind: 'shell' }>, passed: Extract<Action, { kind: 'shell' }>, edits: string[]): Candidate {
  const files = edits.slice(0, 3).map((file) => file.split(/[\\/]/).slice(-3).join('/'));
  const more = edits.length > files.length ? ` and ${edits.length - files.length} more` : '';
  const reason = failed.error ? ` (${clip(failed.error, QUOTE_MAX)})` : '';
  let text = `\`${clip(failed.display, 70)}\` failed${reason}; it passed after editing ${files.join(', ')}${more}.`;
  if (text.length > MEMORY_TEXT_MAX) text = `\`${clip(failed.display, 50)}\` failed; it passed after editing ${files.join(', ')}${more}.`;
  return {
    text,
    type: 'fix',
    scope: 'repo',
    workspace: slice.session.workspaceId,
    method: 'auto-rule',
    source: { sessionId: slice.session.id, turnIndex: passed.turn, eventId: passed.eventId, method: 'auto-rule' },
    entities: [...edits.slice(0, 5), ...edits.slice(0, 5).map((file) => file.split(/[\\/]/).pop() ?? file)],
    evidence: 'fix',
  };
}

/* ------------------------------------------------------------------ "remember …" */

const REMEMBER =
  /(?:^|[.!?]\s*|\n[^\S\n]*)(?:(?:ok|okay|ừ|vâng|nhé|also|and|please|hãy|xin|nhớ|thế|vậy)[,\s]+){0,2}(?:ghi\s*nhớ|ghi\s*nho|nhớ\s+rằng|nho\s+rang|remember(?:\s+that)?|note\s+that|lưu\s+ý\s+rằng)(?:\s*[:,\-\u2013])?/giu;

const TYPE_HINTS: [RegExp, MemoryType][] = [
  [/(?<![\p{L}\p{N}])(?:fix(?:ed)?|bug|sửa|lỗi|workaround)(?![\p{L}\p{N}])/iu, 'fix'],
  [/(?<![\p{L}\p{N}])(?:lesson|bài học|learned|gotcha|đừng bao giờ|never again)(?![\p{L}\p{N}])/iu, 'lesson'],
  [/(?<![\p{L}\p{N}])(?:convention|quy ước|always|luôn luôn|luôn|never|không bao giờ|must|phải|naming|đặt tên)(?![\p{L}\p{N}])/iu, 'convention'],
  [/(?<![\p{L}\p{N}])(?:decid(?:e|ed)|decision|chốt|quyết định|we use|we will use|sẽ dùng|dùng)(?![\p{L}\p{N}])/iu, 'decision'],
];

const GLOBAL_HINT = /(?<![\p{L}\p{N}])(?:mọi repo|tất cả repo|all repos|every repo|toàn cục|globally|across repos|ở mọi nơi)(?![\p{L}\p{N}])/iu;

/** Type of an explicit note, by the words it uses. `fact` when none fits. */
export function guessType(text: string): MemoryType {
  for (const [pattern, type] of TYPE_HINTS) if (pattern.test(text)) return type;
  return 'fact';
}

/** "ghi nhớ …" and "remember …" in the prompts of the slice. The note is the rest of that sentence or line. */
export function detectExplicit(slice: SessionSlice): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const action of slice.actions) {
    if (action.kind !== 'prompt') continue;
    const prompt = replacePrivateBlocks(action.text, ' ');
    REMEMBER.lastIndex = 0;
    while (REMEMBER.exec(prompt)) {
      let start = REMEMBER.lastIndex;
      while (start < prompt.length && /\s/.test(prompt.charAt(start))) start++;
      let stop = start;
      while (stop < prompt.length && !/[\r\n\u2028\u2029]/.test(prompt.charAt(stop))) stop++;
      const line = prompt.slice(start, stop);
      if (!/^.{6}/u.test(line)) continue;
      REMEMBER.lastIndex = stop;
      let end = line.length;
      while (end && /[.\s]/.test(line.charAt(end - 1))) end--;
      const text = line.slice(0, end).replace(/\s+/g, ' ');
      if (text.length < 6) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        text: text.length > MEMORY_TEXT_MAX ? clip(text, MEMORY_TEXT_MAX) : text,
        type: guessType(text),
        scope: GLOBAL_HINT.test(text) ? 'global' : 'repo',
        workspace: slice.session.workspaceId,
        method: 'user',
        source: { sessionId: slice.session.id, turnIndex: action.turn, eventId: action.eventId, method: 'user' },
        entities: [],
        evidence: 'explicit',
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ corrections */

/**
 * What marks a prompt as a correction (docs/design/rules-audit.md §2.1): `/correct`, the MCP prompt as a client names it
 * (`/mcp__<server>__correct`), `correction:`, `sửa lại:` or `sai rồi`, with or without accents, at the start of the prompt.
 */
const CORRECTION_MARKER =
  /^(?:\/(?:mcp__[\w-]+__)?correct(?![\p{L}\p{N}_-])|correction\s*:|s(?:ử|u)a\s+l(?:ạ|a)i\s*:|sai\s+r(?:ồ|o)i(?![\p{L}\p{N}]))[\s:,.\-–]*/iu;
/** Splits "what was wrong -> what is right". */
const CORRECTION_ARROW = /\s*(?:->|=>|→)\s*/;
/** Fenced code, closed or running to the end of the text. */
const CODE_FENCE = /(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\1[`~]*[ \t]*(?=\n|$)|$)/g;

export interface CorrectionCandidate {
  /** What the agent did. Empty when the person gave no "wrong -> right" split. */
  wrong: string;
  right: string;
  workspace: string;
  sessionId: string;
  /** Time of the prompt, in ms. */
  ts: number;
  turn: number;
  eventId: string | null;
}

/**
 * Prompts that start with a correction marker. Text in code fences is ignored, and a prompt that starts with a fence is not a
 * correction. "wrong -> right" fills both sides; without the arrow the person's words are the `right` side. Only sessions
 * whose repo keeps content have prompts to read.
 */
export function detectCorrections(slice: SessionSlice): CorrectionCandidate[] {
  if (slice.content === 'off') return [];
  const out: CorrectionCandidate[] = [];
  const seen = new Set<string>();
  for (const action of slice.actions) {
    if (action.kind !== 'prompt') continue;
    const prompt = replacePrivateBlocks(action.text, ' ').normalize('NFC').trim();
    const marker = CORRECTION_MARKER.exec(prompt);
    if (!marker) continue;
    const rest = prompt.slice(marker[0].length).replace(CODE_FENCE, ' ').replace(/\s+/g, ' ').trim();
    if (rest.length < 3) continue;
    const parts = rest.split(CORRECTION_ARROW);
    const wrong = parts.length > 1 ? (parts[0] ?? '') : '';
    const right = parts.length > 1 ? parts.slice(1).join(' -> ') : rest;
    const key = `${wrong}|${right}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      wrong,
      right,
      workspace: slice.session.workspaceId,
      sessionId: slice.session.id,
      ts: action.ts,
      turn: action.turn,
      eventId: action.eventId,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ facts from code */

/**
 * Up to three facts about the repo from its profile: how it builds and tests, its stack, its monorepo layout. Each fact
 * starts with a fixed prefix so a later scan edits the earlier fact instead of adding a second one.
 */
export function factsFromProfile(profile: ProjectProfileAuto): { prefix: string; text: string }[] {
  const facts: { prefix: string; text: string }[] = [];
  const repo = profile.workspace;
  const commands = (['build', 'test', 'lint', 'dev'] as const).filter((key) => profile.scripts[key]).map((key) => `${key}: ${clip(profile.scripts[key]!, 60)}`);
  if (commands.length > 0) {
    const prefix = `Commands of ${repo}:`;
    facts.push({ prefix, text: clip(`${prefix} ${commands.join('; ')}.`, MEMORY_TEXT_MAX) });
  }
  const stack = profile.stack
    .slice(0, 8)
    .map((item) => (item.version ? `${item.name}@${item.version}` : item.name))
    .join(', ');
  if (stack) {
    const prefix = `Stack of ${repo}:`;
    facts.push({ prefix, text: clip(`${prefix} ${stack}.`, MEMORY_TEXT_MAX) });
  }
  if (profile.monorepo && profile.monorepo.packages.length > 1) {
    const prefix = `Layout of ${repo}:`;
    const packages = profile.monorepo.packages.slice(0, 10).join(', ');
    facts.push({ prefix, text: clip(`${prefix} ${profile.monorepo.tool ?? 'workspaces'} monorepo with packages ${packages}.`, MEMORY_TEXT_MAX) });
  }
  return facts;
}
