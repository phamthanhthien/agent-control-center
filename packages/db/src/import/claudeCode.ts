import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { toPosix } from '@acc/core';
import {
  ACTIVE_MS,
  asText,
  fillTimes,
  isRecord,
  lastTs,
  onlyTemporary,
  parseJson,
  skip,
  type ImportedSession,
  type ReaderContext,
  type Step,
} from './common.js';

/*
 * Claude Code keeps one JSONL per session at `<claude dir>/projects/<encoded cwd>/<session id>.jsonl`
 * (`$CLAUDE_CONFIG_DIR`, else `~/.claude`). One JSON object per line, with a top-level `type`:
 *   user / assistant   { uuid, parentUuid, sessionId, timestamp (ISO), cwd, gitBranch, isSidechain, isMeta,
 *                        message: { role, model?, content: string | block[] } }
 *   summary            { summary, leafUuid }   (no timestamp)
 *   file-history-snapshot, queue-operation, system, ...  (not read)
 * Blocks: `text`, `thinking`, `tool_use` { id, name, input }, `tool_result` { tool_use_id, content, is_error }. A
 * tool_result arrives in a later `user` line. Timestamps are not always in file order, and sub-agent files
 * (`agent-*.jsonl`, `isSidechain: true`) share the parent's sessionId, so they are left out.
 * Sources: https://github.com/kvsankar/agent-history/blob/master/docs/claude-format.md (reverse-engineered, Claude
 * Code has no public spec for this file). The parser skips every line type and field it does not know.
 */

type ToolStep = Extract<Step, { kind: 'tool' }>;

/** Wrapper texts Claude Code stores as `user` lines that the person did not type. */
const NOT_A_PROMPT = [/^<command-(?:name|message|args)>/, /^<local-command-/, /^Caveat: The messages below were generated/, /^<system-reminder>/];

function blockText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const out: string[] = [];
  for (const block of content) {
    if (typeof block === 'string') out.push(block);
    else if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') out.push(block.text);
    else if (isRecord(block) && block.type !== 'image' && block.type !== 'tool_reference' && typeof block.text === 'string') out.push(block.text);
  }
  return out.join('\n');
}

export interface ParsedClaude {
  steps: Step[];
  cwds: string[];
  model?: string;
  title?: string;
  startedMs: number | null;
  endedMs: number | null;
}

/** Turn the lines of one session file into steps. Exported for tests. Never throws on a bad line. */
export function parseClaudeLines(lines: string[]): ParsedClaude {
  const steps: Step[] = [];
  const tools = new Map<string, ToolStep>();
  const cwdCount = new Map<string, number>();
  let model: string | undefined;
  let summary: string | undefined;
  let named: string | undefined;
  let startedMs: number | null = null;
  let endedMs: number | null = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const entry = parseJson<Record<string, unknown>>(line);
    if (!isRecord(entry)) continue;
    const type = entry.type;
    if (type === 'summary') {
      if (summary === undefined && typeof entry.summary === 'string' && entry.summary.trim()) summary = entry.summary.trim();
      continue;
    }
    if (type === 'custom-title' || type === 'ai-title') {
      const title = entry.customTitle ?? entry.aiTitle ?? entry.title;
      if (typeof title === 'string' && title.trim() && (type === 'custom-title' || named === undefined)) named = title.trim();
      continue;
    }
    if (type !== 'user' && type !== 'assistant') continue;
    if (entry.isSidechain === true) continue;
    const message = entry.message;
    if (!isRecord(message)) continue;
    const parsedTs = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN;
    const ts = Number.isNaN(parsedTs) ? null : parsedTs;
    if (ts !== null) {
      startedMs = startedMs === null ? ts : Math.min(startedMs, ts);
      endedMs = endedMs === null ? ts : Math.max(endedMs, ts);
    }
    if (typeof entry.cwd === 'string' && entry.cwd) cwdCount.set(entry.cwd, (cwdCount.get(entry.cwd) ?? 0) + 1);
    const content = message.content;
    if (type === 'user') {
      if (entry.isMeta === true || entry.isCompactSummary === true) continue;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!isRecord(block) || block.type !== 'tool_result') continue;
          const tool = tools.get(String(block.tool_use_id));
          if (!tool) continue;
          tool.output = blockText(block.content);
          tool.ok = block.is_error !== true;
        }
      }
      const hasResult = Array.isArray(content) && content.some((block) => isRecord(block) && block.type === 'tool_result');
      const text = blockText(content).trim();
      if (hasResult && !text) continue;
      if (text && !NOT_A_PROMPT.some((pattern) => pattern.test(text))) steps.push({ kind: 'prompt', ts, text });
      continue;
    }
    if (typeof message.model === 'string' && message.model && message.model !== '<synthetic>') model = message.model;
    if (typeof content === 'string') {
      if (content.trim()) steps.push({ kind: 'reply', ts, text: content });
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (!isRecord(block)) continue;
      if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) steps.push({ kind: 'reply', ts, text: block.text });
      else if (block.type === 'tool_use') {
        const tool: ToolStep = {
          kind: 'tool',
          ts,
          id: String(block.id ?? `tool-${steps.length}`),
          name: String(block.name ?? 'unknown'),
          input: block.input,
        };
        tools.set(tool.id, tool);
        steps.push(tool);
      }
    }
  }
  // The folder most lines were written in first; a session that moved folders still lists the others.
  const cwds = [...cwdCount.entries()].sort((a, b) => b[1] - a[1]).map(([cwd]) => cwd);
  const firstPrompt = steps.find((step) => step.kind === 'prompt');
  const title = named ?? summary ?? (firstPrompt ? firstPrompt.text.replace(/\s+/g, ' ').trim().slice(0, 100) : undefined);
  return { steps, cwds, model, title, startedMs, endedMs };
}

export function* readClaudeCode(context: ReaderContext): Generator<ImportedSession> {
  const root = context.paths.claudeProjects;
  if (!existsSync(root)) return;
  let folders: string[];
  try {
    folders = readdirSync(root).sort();
  } catch {
    return;
  }
  for (const folder of folders) {
    const dir = path.join(root, folder);
    let names: string[];
    try {
      if (!statSync(dir).isDirectory()) continue;
      names = readdirSync(dir).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      // `agent-*.jsonl` are sub-agent transcripts of a session whose own file is read.
      if (!name.endsWith('.jsonl') || name.startsWith('agent-')) continue;
      const file = path.join(dir, name);
      const nativeId = name.slice(0, -'.jsonl'.length);
      context.stats.found += 1;
      try {
        if (context.known('claude-code', nativeId)) continue;
        const parsed = parseClaudeLines(readFileSync(file, 'utf8').split('\n'));
        if (parsed.startedMs === null || parsed.endedMs === null) {
          skip(context.stats, parsed.steps.length === 0 ? 'no conversation' : 'no start time');
          continue;
        }
        if (context.now - parsed.endedMs < ACTIVE_MS) {
          skip(context.stats, 'still running');
          continue;
        }
        if (context.since !== undefined && parsed.endedMs < context.since) {
          skip(context.stats, 'before --since');
          continue;
        }
        if (onlyTemporary(context, parsed.cwds)) {
          skip(context.stats, 'temporary folder');
          continue;
        }
        if (!parsed.steps.some((step) => step.kind === 'prompt')) {
          skip(context.stats, 'no prompt');
          continue;
        }
        fillTimes(parsed.steps, parsed.startedMs, parsed.endedMs);
        yield {
          source: 'claude',
          target: 'claude-code',
          surface: 'cli',
          nativeId,
          title: parsed.title,
          paths: parsed.cwds.map(toPosix),
          model: parsed.model,
          startedMs: parsed.startedMs,
          endedMs: Math.max(parsed.endedMs, lastTs(parsed.steps, parsed.startedMs)),
          steps: parsed.steps,
        };
      } catch (error) {
        context.stats.errors.push(`${name}: ${error instanceof Error ? error.message : asText(error)}`);
      }
    }
  }
}
