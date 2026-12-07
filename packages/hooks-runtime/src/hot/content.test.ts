import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ContentRecord } from '@acc/core';
import { bundleHook } from '../bundle.js';
import { FAKE_GH_TOKEN, SENTINEL, hermesFixtures, kiroCliContentFixtures } from '../fixtures.js';
import { buildContent, outputText, splitPatch } from './content.js';
import { normalizeKiro } from './kiro.js';
import { runHook, stdoutFor } from './run.js';

const env = {};
const ROOT = '/Users/thien/code/app';
const build = (target: string, native: string, payload: unknown): ContentRecord => {
  const record = buildContent(target, native, payload, env, 1_800_000_000_000);
  expect(record).not.toBeNull();
  return record as ContentRecord;
};

describe('Kiro CLI content (payloads captured on kiro-cli 2.27.1)', () => {
  const f = kiroCliContentFixtures;

  it('keeps the prompt and the reply, redacted', () => {
    const prompt = build('kiro', 'userPromptSubmit', f.userPromptSubmit);
    expect(prompt).toMatchObject({ kind: 'prompt', sessionKey: '2bcbc5d0-cd13-4b48-88a8-ef66f3ccb267', surface: 'cli', root: ROOT });
    expect(prompt.text).toContain('Read a.txt');
    expect(prompt.text).not.toContain(FAKE_GH_TOKEN);
    const reply = build('kiro', 'stop', f.stop);
    expect(reply.kind).toBe('reply');
    expect(reply.text).toContain('**bold**');
    expect(reply.text).not.toContain(SENTINEL);
  });

  it('keeps tool input and output, and the edit of a write tool', () => {
    const read = build('kiro', 'postToolUse', f.postToolUseRead);
    expect(read).toMatchObject({ kind: 'tool', tool: 'read', output: 'hello' });
    expect(read.input).toContain('a.txt');
    const replace = build('kiro', 'postToolUse', f.postToolUseStrReplace);
    expect(replace.edits).toEqual([{ path: 'a.txt', op: 'edit', old: 'hello', new: 'hi' }]);
    expect(replace.input).not.toContain('oldStr');
    const create = build('kiro', 'postToolUse', f.postToolUseCreate);
    expect(create.edits?.[0]).toMatchObject({ path: 'b.txt', op: 'create' });
    expect(create.edits?.[0]?.new).toContain('Second line.');
    expect(JSON.stringify(create)).not.toContain(SENTINEL);
    const mcp = build('kiro', 'postToolUse', f.postToolUseMcp);
    expect(mcp).toMatchObject({ tool: '@acc/get_rules', output: '# Rules\n- line endings' });
  });

  it('keeps the full redacted shell command and its output', () => {
    const shell = build('kiro', 'postToolUse', f.postToolUseShell);
    expect(shell.command).toContain('cd /tmp && GITHUB_TOKEN=');
    expect(shell.command).toContain('pnpm test && git commit');
    expect(shell.output).toContain('exit status: 0');
    expect(JSON.stringify(shell)).not.toContain(FAKE_GH_TOKEN);
    expect(JSON.stringify(shell)).not.toContain(SENTINEL);
  });

  it('never stores what a .env file contains, only its path', () => {
    const read = build('kiro', 'postToolUse', f.postToolUseReadEnv);
    expect(read.output).toBe('[redacted: sensitive file, content not stored]');
    expect(read.input).toContain('.env.local');
    expect(JSON.stringify(read)).not.toContain(SENTINEL);
    const write = build('kiro', 'postToolUse', { ...f.postToolUseCreate, tool_input: { command: 'create', path: '.env', content: `TOKEN=${SENTINEL}` } });
    expect(write.edits).toEqual([{ path: '.env', op: 'create', redacted: true }]);
    expect(JSON.stringify(write)).not.toContain(SENTINEL);
  });

  it('derives file.edit with line counts and one shell.exec per call from the metadata normalizer', () => {
    const create = normalizeKiro('postToolUse', f.postToolUseCreate, env);
    expect(create.map((event) => event.type)).toEqual(['tool.call', 'file.edit']);
    expect(create[1]?.file).toEqual({ path: 'b.txt', op: 'create', added: 3, removed: 0 });
    const replace = normalizeKiro('postToolUse', f.postToolUseStrReplace, env);
    expect(replace[1]?.file).toEqual({ path: 'a.txt', op: 'edit', added: 1, removed: 1 });
    const shell = normalizeKiro('postToolUse', f.postToolUseShell, env);
    expect(shell.filter((event) => event.type === 'shell.exec').map((event) => event.shell)).toEqual([{ program: 'pnpm', sub: 'test' }]);
    expect(normalizeKiro('userPromptSubmit', f.userPromptSubmit, env)[0]?.type).toBe('turn.start');
    expect(JSON.stringify(normalizeKiro('userPromptSubmit', f.userPromptSubmit, env))).not.toContain('Read a.txt');
  });
});

describe('Cursor content', () => {
  const common = { conversation_id: 'c1', generation_id: 'g1', workspace_roots: [ROOT] };

  it('prompt, reply, thought, file edit and shell', () => {
    expect(build('cursor', 'beforeSubmitPrompt', { ...common, prompt: `fix ${FAKE_GH_TOKEN}` }).text).toBe('fix [REDACTED:github-token]');
    expect(build('cursor', 'afterAgentResponse', { ...common, text: 'All done' })).toMatchObject({ kind: 'reply', text: 'All done', turnKey: 'g1' });
    expect(build('cursor', 'afterAgentThought', { ...common, text: 'thinking', duration_ms: 10 })).toMatchObject({ kind: 'thought' });
    const edit = build('cursor', 'afterFileEdit', { ...common, file_path: `${ROOT}/src/a.ts`, edits: [{ old_string: 'a', new_string: 'b' }] });
    expect(edit.edits).toEqual([{ path: 'src/a.ts', op: 'edit', old: 'a', new: 'b' }]);
    const shell = build('cursor', 'afterShellExecution', { ...common, command: 'pnpm test', output: 'ok', duration: 12 });
    expect(shell).toMatchObject({ kind: 'shell', command: 'pnpm test', output: 'ok', durationMs: 12, standalone: true });
    expect(buildContent('cursor', 'postToolUse', { ...common, tool_name: 'MCP:get_rules' }, env, 1)).toBeNull();
  });

  it('prints exactly what beforeSubmitPrompt needs to continue', () => {
    expect(stdoutFor('cursor', 'beforeSubmitPrompt')).toBe('{"continue":true}\n');
    expect(stdoutFor('cursor', 'afterAgentResponse')).toBe('{}\n');
    expect(stdoutFor('kiro', 'userPromptSubmit')).toBe('');
    expect(stdoutFor('kiro', 'UserPromptSubmit')).toBe('');
    expect(stdoutFor('claude-code', 'UserPromptSubmit')).toBe('');
  });
});

describe('Kiro .kiro/hooks content', () => {
  it('keeps an empty reply for a Stop without assistant_response, so ingest can read messages.jsonl', () => {
    const sessionKey = 'sess_990f32ae-7842-4d8f-8062-dda4c852b21b';
    const stop = build('kiro', 'Stop', { session_id: sessionKey, cwd: ROOT, hook_event_name: 'Stop' });
    expect(stop).toMatchObject({ kind: 'reply', sessionKey });
    expect(stop.text).toBeUndefined();
    expect(buildContent('kiro', 'Stop', { session_id: 'not-a-kiro-id', cwd: ROOT }, env, 1)).toBeNull();
  });
});
describe('Claude Code and Codex content', () => {
  it('reads the reply from the transcript at ingest, and splits apply_patch per file', () => {
    const stop = build('claude-code', 'Stop', { session_id: 's1', cwd: ROOT, transcript_path: '/tmp/t.jsonl' });
    expect(stop).toMatchObject({ kind: 'reply', transcript: '/tmp/t.jsonl' });
    expect(build('codex', 'UserPromptSubmit', { session_id: 's1', cwd: ROOT, turn_id: 't1', prompt: 'hi' })).toMatchObject({
      kind: 'prompt',
      text: 'hi',
      turnKey: 't1',
    });
    const patch = '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new\n*** Add File: .env\n+SECRET=1\n*** End Patch';
    const rec = build('codex', 'PostToolUse', { session_id: 's1', cwd: ROOT, tool_name: 'apply_patch', tool_input: { command: patch }, tool_response: 'ok' });
    expect(rec.edits).toEqual([
      { path: 'src/a.ts', op: 'edit', patch: '@@\n-old\n+new' },
      { path: '.env', op: 'create', redacted: true },
    ]);
    expect(splitPatch(patch)).toHaveLength(2);
    const edit = build('claude-code', 'PostToolUse', {
      session_id: 's1',
      cwd: ROOT,
      tool_name: 'Edit',
      tool_input: { file_path: `${ROOT}/x.ts`, old_string: 'a', new_string: 'b' },
    });
    expect(edit.edits).toEqual([{ path: 'x.ts', op: 'edit', old: 'a', new: 'b' }]);
    expect(buildContent('claude-code', 'UserPromptSubmit', { cursor_version: '1', prompt: 'x' }, env, 1)).toBeNull();
  });

  it('flattens Kiro tool responses', () => {
    expect(outputText({ items: [{ Text: 'a' }, { Json: { exit_status: 'exit status: 1', stdout: 'out', stderr: 'err' } }] })).toBe(
      'a\nexit status: 1\nout\n[stderr]\nerr'
    );
  });
});

function homeWith(roots: string[]): string {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-content-'));
  writeFileSync(path.join(home, 'telemetry.on'), '{"shell":"program+sub"}');
  writeFileSync(path.join(home, 'content.json'), JSON.stringify({ roots }));
  return home;
}

describe('Hermes content (payloads written from the Hermes docs)', () => {
  const f = hermesFixtures;

  it('keeps the prompt and the reply, redacted, and never the conversation history', () => {
    const prompt = build('hermes', 'pre_llm_call', {
      ...f.pre_llm_call,
      extra: { ...(f.pre_llm_call!.extra as object), user_message: `deploy with ${FAKE_GH_TOKEN}` },
    });
    expect(prompt).toMatchObject({ kind: 'prompt', target: 'hermes', sessionKey: 'sess_abc123', turnKey: 'turn-1', root: ROOT });
    expect(prompt.text).toContain('deploy with');
    expect(JSON.stringify(prompt)).not.toContain(FAKE_GH_TOKEN);
    const reply = build('hermes', 'post_llm_call', f.post_llm_call);
    expect(reply).toMatchObject({ kind: 'reply', text: 'Done: fixed it.' });
    expect(JSON.stringify(reply)).not.toContain(SENTINEL);
    const parts = build('hermes', 'pre_llm_call', {
      ...f.pre_llm_call,
      extra: {
        user_message: [
          { type: 'text', text: 'look at this' },
          { type: 'image_url', image_url: SENTINEL },
        ],
      },
    });
    expect(parts.text).toBe('look at this');
    expect(buildContent('hermes', 'on_session_start', f.on_session_start, env, 1)).toBeNull();
  });

  it('keeps the tool call, its output and the edit of a file tool', () => {
    const shell = build('hermes', 'post_tool_call', f.post_tool_call_terminal);
    expect(shell).toMatchObject({ kind: 'tool', tool: 'terminal', ok: true, durationMs: 1500, useId: 'call_1' });
    expect(shell.command).toContain('pnpm test');
    expect(shell.output).toContain('exit_code');
    expect(JSON.stringify(shell)).not.toContain(FAKE_GH_TOKEN);
    const write = build('hermes', 'post_tool_call', f.post_tool_call_write_file);
    expect(write.edits?.[0]).toMatchObject({ path: 'src/new.ts', op: 'edit' });
    expect(write.input).not.toContain('"content"');
    const patch = build('hermes', 'post_tool_call', f.post_tool_call_patch);
    expect(patch.edits).toEqual([{ path: 'src/a.ts', op: 'edit', old: 'one\n', new: 'two\nthree\n' }]);
    expect(build('hermes', 'post_tool_call', f.post_tool_call_error).ok).toBe(false);
  });

  it('writes content only for a workspace with content on', async () => {
    const on = homeWith([ROOT]);
    const events = await runHook(['hermes', 'post_llm_call'], { ACC_HOME: on }, Readable.from([JSON.stringify(f.post_llm_call)]));
    expect(events[0]?.cid).toBeTruthy();
    const off = homeWith(['/somewhere/else']);
    const offEvents = await runHook(['hermes', 'post_llm_call'], { ACC_HOME: off }, Readable.from([JSON.stringify(f.post_llm_call)]));
    expect(offEvents[0]?.cid).toBeUndefined();
    expect(offEvents[0]?.type).toBe('turn.stop');
    expect(readdirSync(off)).not.toContain('content-spool');
  });
});

function allFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, name.name);
    if (name.isDirectory()) out.push(...allFiles(full));
    else out.push(full);
  }
  return out;
}

describe('runHook with content', () => {
  it('writes content only for workspaces listed in content.json, and links it to the event', async () => {
    const on = homeWith([ROOT]);
    const events = await runHook(['kiro', 'postToolUse'], { ACC_HOME: on }, Readable.from([JSON.stringify(kiroCliContentFixtures.postToolUseStrReplace)]));
    expect(events[0]?.cid).toBeTruthy();
    const spool = readdirSync(path.join(on, 'content-spool'));
    expect(spool).toHaveLength(1);
    const record = JSON.parse(readFileSync(path.join(on, 'content-spool', spool[0]!), 'utf8')) as ContentRecord;
    expect(record.cid).toBe(events[0]?.cid);
    const off = homeWith(['/somewhere/else']);
    const offEvents = await runHook(['kiro', 'postToolUse'], { ACC_HOME: off }, Readable.from([JSON.stringify(kiroCliContentFixtures.postToolUseStrReplace)]));
    expect(offEvents[0]?.cid).toBeUndefined();
    expect(readdirSync(off)).not.toContain('content-spool');
    // The prompt hook still records a metadata turn when content is off.
    const prompt = await runHook(['kiro', 'userPromptSubmit'], { ACC_HOME: off }, Readable.from([JSON.stringify(kiroCliContentFixtures.userPromptSubmit)]));
    expect(prompt.map((event) => event.type)).toEqual(['turn.start']);
  });

  it('a planted secret never reaches disk (bundled hook, every content fixture)', () => {
    const home = homeWith([ROOT]);
    mkdirSync(path.join(home, 'bin'), { recursive: true });
    const shim = path.join(home, 'bin', 'acc-hook.mjs');
    writeFileSync(shim, bundleHook());
    for (const [name, payload] of Object.entries(kiroCliContentFixtures)) {
      const native = String(payload.hook_event_name);
      const result = spawnSync(process.execPath, [shim, 'kiro', native], {
        input: JSON.stringify(payload),
        env: { ...process.env, ACC_HOME: home },
        encoding: 'utf8',
      });
      expect(result.status, name).toBe(0);
      expect(result.stdout, name).toBe('');
    }
    const cursor = spawnSync(process.execPath, [shim, 'cursor', 'beforeSubmitPrompt'], {
      input: JSON.stringify({ conversation_id: 'c', workspace_roots: [ROOT], prompt: `deploy with ${FAKE_GH_TOKEN} and password=${SENTINEL}` }),
      env: { ...process.env, ACC_HOME: home },
      encoding: 'utf8',
    });
    expect(cursor.status).toBe(0);
    expect(cursor.stdout).toBe('{"continue":true}\n');
    const files = allFiles(home).filter((file) => !file.endsWith('acc-hook.mjs'));
    expect(files.some((file) => file.includes('content-spool'))).toBe(true);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toContain(SENTINEL);
      expect(text, file).not.toContain(FAKE_GH_TOKEN);
    }
  });

  it('beforeSubmitPrompt continues even when stdin is broken or telemetry is off', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-off-'));
    const shim = path.join(home, 'acc-hook.mjs');
    writeFileSync(shim, bundleHook());
    for (const input of ['', '{{{', 'null']) {
      const result = spawnSync(process.execPath, [shim, 'cursor', 'beforeSubmitPrompt'], { input, env: { ...process.env, ACC_HOME: home }, encoding: 'utf8' });
      expect(result.status).toBe(0);
      expect(result.stdout).toBe('{"continue":true}\n');
    }
  });
});
