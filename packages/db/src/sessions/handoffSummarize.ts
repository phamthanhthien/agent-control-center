import type { AccDatabase } from '../client.js';
import {
  buildExcerpt,
  defaultRunner,
  providerAvailable,
  runProvider,
  scrub,
  type Availability,
  type Provider,
  type Runner,
  ANSI,
} from '../memory/extract/llm.js';
import { llmCallsToday, recordRun } from '../memory/extract/pipeline.js';
import { loadSlice } from '../memory/extract/slice.js';
import { memorySettings } from '../memory/settings.js';
import { contentStateOf } from './content.js';
import { cleanNarrative, getHandoff, handoffSettings, saveNarrative, type HandoffNarrative, type HandoffRow } from './handoff.js';

/*
 * `acc handoff write --summarize` (docs/spec-handoff.md §5.2, H5). The CLI of the chosen tool (Kiro by default) reads a short,
 * redacted excerpt of the thread's latest session and writes the narrative part of the handoff. It costs one credit of that
 * tool, counts as one LLM call against `daily_llm_limit`, and is skipped when the repo keeps no session content.
 * PRIVACY: the excerpt goes through the same double redaction as memory extraction; the answer is redacted again on save.
 */

export type SummarizeStatus = 'ok' | 'disabled' | 'content-off' | 'no-thread' | 'no-prompts' | 'limit' | 'unavailable' | 'error';

export interface SummarizeOptions {
  accHome: string;
  workspaceId: string;
  branch: string;
  spec?: string;
  /** Overrides the tool of the setting (`--tool`). */
  tool?: Provider;
  runner?: Runner;
  /** Replaces the install and login check (tests). */
  availability?: (provider: Provider) => Availability;
  now?: number;
}

export interface SummarizeResult {
  status: SummarizeStatus;
  tool?: Provider;
  /** Why the automatic summary was kept. */
  reason?: string;
  row?: HandoffRow | null;
}

/** The first balanced JSON object in a text, or null. */
export function firstObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i]!;
    if (inString) {
      if (char === '\\') i += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Lenient parse of the answer: strips ANSI and fences, accepts trailing commas, and joins a list into lines. */
export function parseNarrative(stdout: string): { narrative: HandoffNarrative; error?: string } {
  const cleaned = stdout.replace(ANSI, '').replace(/```(?:json)?/gi, '');
  const chunk = firstObject(cleaned);
  if (!chunk) return { narrative: {}, error: 'no JSON object in the answer' };
  let value: unknown;
  try {
    value = JSON.parse(chunk);
  } catch {
    try {
      value = JSON.parse(chunk.replace(/,\s*([\]}])/g, '$1'));
    } catch (error) {
      return { narrative: {}, error: `answer is not valid JSON: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  const raw = value as Record<string, unknown>;
  const input: Record<string, unknown> = {};
  for (const key of ['goal', 'done', 'decisions', 'next']) {
    const item = raw[key];
    if (typeof item === 'string') input[key] = item;
    else if (Array.isArray(item)) input[key] = item.filter((part): part is string => typeof part === 'string').join('\n');
  }
  const narrative = cleanNarrative(input);
  // `notes` is for what the agent adds by hand; the model fills the four fixed sections only.
  delete narrative.notes;
  if (!narrative.goal && !narrative.done && !narrative.next) return { narrative, error: 'the answer has no goal, done or next' };
  return { narrative };
}

export function buildSummaryPrompt(excerpt: { text: string }, context: { repo: string; branch: string; tool: string }): string {
  return [
    'You write the handoff of a coding-agent session, so the next session (maybe in another tool) can continue. Do not use any tools. Do not explain.',
    `Repo: ${context.repo}. Branch: ${context.branch}. Tool: ${context.tool}.`,
    'Reply with ONLY one JSON object (no markdown fence) with these string fields, each at most 600 characters, plain text, no secrets:',
    '{"goal": what the person is trying to achieve,',
    ' "done": what has been done so far (short list in one string, separated by "; "),',
    ' "decisions": decisions taken and why (empty string when there are none),',
    ' "next": the single next step to take}',
    'Write in the language the person used in their prompts. Only state what the excerpt supports; use an empty string when unsure.',
    '',
    '--- SESSION EXCERPT ---',
    excerpt.text,
    '--- END ---',
  ].join('\n');
}

/**
 * Write the narrative of one thread with an LLM. Never throws and never loses the automatic summary: any status other than
 * `ok` leaves the handoff as it was.
 */
export function summarizeHandoff(db: AccDatabase, options: SummarizeOptions): SummarizeResult {
  const now = options.now ?? Date.now();
  const settings = handoffSettings(db, options.workspaceId);
  if (!settings.enabled) return { status: 'disabled', reason: 'handoff is off for this workspace' };
  const tool = options.tool ?? (settings.summarizeTool === 'off' ? null : settings.summarizeTool);
  if (!tool) return { status: 'disabled', reason: 'summarize is off in the handoff settings' };
  if (contentStateOf(db, options.workspaceId) !== 'on') return { status: 'content-off', tool, reason: 'this repo keeps no session content' };
  const row = getHandoff(db, options.workspaceId, options.branch, options.spec);
  if (!row?.lastSessionId) return { status: 'no-thread', tool, row, reason: 'no handoff with a session for this branch yet' };
  const slice = loadSlice(db, row.lastSessionId, { accHome: options.accHome });
  const excerpt = slice ? buildExcerpt(slice) : null;
  if (!slice || !excerpt || excerpt.prompts === 0) return { status: 'no-prompts', tool, row, reason: 'the latest session has no stored prompts' };
  if (llmCallsToday(db, tool, now) >= memorySettings(db, options.workspaceId).dailyLlmLimit)
    return { status: 'limit', tool, row, reason: `the daily LLM limit of ${tool} is used up` };
  const runner = options.runner ?? defaultRunner;
  const found = options.availability ? options.availability(tool) : providerAvailable(tool, runner);
  if (!found.ready) return { status: 'unavailable', tool, row, reason: found.reason };
  const base = { sessionId: row.lastSessionId, workspaceId: options.workspaceId, trigger: 'manual', now, method: 'handoff', tool } as const;
  const prompt = buildSummaryPrompt(excerpt, { repo: options.workspaceId, branch: scrub(options.branch), tool: slice.session.targetId });
  const outcome = runProvider(tool, prompt, runner);
  const parsed = outcome.ok ? parseNarrative(outcome.stdout) : { narrative: {}, error: outcome.error };
  if (!outcome.ok || parsed.error) {
    const error = outcome.error ?? parsed.error ?? 'unknown error';
    recordRun(db, { ...base, status: 'error', error, inputBytes: excerpt.bytes, durationMs: outcome.durationMs });
    return { status: 'error', tool, row, reason: error };
  }
  const saved = saveNarrative(db, options.accHome, {
    workspaceId: options.workspaceId,
    branch: options.branch,
    spec: options.spec,
    narrative: { ...parsed.narrative },
    now,
  });
  recordRun(db, {
    ...base,
    status: 'ok',
    items: Object.keys(parsed.narrative).length,
    inputBytes: excerpt.bytes,
    durationMs: outcome.durationMs,
    lastEventId: slice.lastEventId,
  });
  return { status: 'ok', tool, row: saved };
}
