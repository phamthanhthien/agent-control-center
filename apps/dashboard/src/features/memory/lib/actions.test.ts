import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addMemoryAction,
  commitImportAction,
  memoryBulkAction,
  previewImportAction,
  reviewStepAction,
  setConfirmedOnlyAction,
  setMemoryLimitAction,
  setMemoryLlmAction,
} from './actions';

/** The memory actions call the server routes and turn the answers into the messages the views show. */

const calls: { url: string; method: string; body: unknown }[] = [];
let answers: { status: number; body: unknown }[] = [];

beforeEach(() => {
  calls.length = 0;
  answers = [];
  vi.stubGlobal('window', { location: { origin: 'http://127.0.0.1:4999' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const text = request.method === 'GET' ? '' : await request.text();
      calls.push({ url: new URL(request.url).pathname, method: request.method, body: text ? JSON.parse(text) : null });
      const next = answers.shift() ?? { status: 200, body: { status: 'ok' } };
      return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('memory actions', () => {
  it('add a memory and say what the server did with it', async () => {
    answers.push({ status: 200, body: { status: 'ok', result: { op: 'add', id: 'ABCDEF12', action: 'created', contradictions: 1, review: 0 } } });
    expect(await addMemoryAction({ text: '  Use pnpm.  ', type: 'convention', scope: 'repo', workspace: 'app' })).toEqual({
      ok: true,
      id: 'ABCDEF12',
      message: 'Memory added. It contradicts an active memory, so it waits in To review.',
    });
    expect(calls).toEqual([
      {
        url: '/api/v1/memory/item',
        method: 'POST',
        body: { op: 'add', text: 'Use pnpm.', type: 'convention', scope: 'repo', workspace: 'app', pending: false },
      },
    ]);
  });

  it('refuse bad input before sending anything', async () => {
    expect(await addMemoryAction({ text: '   ', type: 'fact', scope: 'global' })).toEqual({ ok: false, message: 'Write the memory first' });
    expect((await memoryBulkAction('pin', ['../etc'])).ok).toBe(false);
    expect((await memoryBulkAction('pin', [])).ok).toBe(false);
    expect((await setMemoryLimitAction('app', 501)).ok).toBe(false);
    expect((await setMemoryLlmAction('a b', 'kiro')).ok).toBe(false);
    expect((await previewImportAction({ content: 'x'.repeat(900_001) })).message).toContain('acc memory import');
    expect(calls).toEqual([]);
  });

  it('show the reason of a refusal and of an unreachable server', async () => {
    answers.push({ status: 200, body: { status: 'failed', message: 'No memory MISSING1' } });
    expect(await memoryBulkAction('approve', ['MISSING1'])).toEqual({ ok: false, message: 'No memory MISSING1' });
    answers.push({ status: 502, body: { status: 'unreachable', error: 'The ACC server did not answer; run acc server status' } });
    expect(await setConfirmedOnlyAction(true)).toEqual({ ok: false, message: 'The ACC server did not answer; run acc server status' });
  });

  it('send settings with null for the default and count bulk results', async () => {
    answers.push({ status: 200, body: { status: 'ok' } }, { status: 200, body: { status: 'ok', count: 2 } });
    expect((await setMemoryLlmAction('*', 'auto')).message).toBe('Extraction for every repo: the tool of each session.');
    expect((await memoryBulkAction('forget', ['ABCDEF12', 'ABCDEF13'])).message).toBe('Forgot 2 memories.');
    expect(calls.map((call) => call.body)).toEqual([
      { workspace: '*', key: 'llm_provider', value: null },
      { op: 'forget', ids: ['ABCDEF12', 'ABCDEF13'] },
    ]);
  });

  it('preview and commit an import through one route', async () => {
    answers.push(
      {
        status: 200,
        body: { status: 'ok', mode: 'preview', preview: { format: 'markdown', counts: { create: 2, merge: 1, skip: 0 }, warnings: [], items: [], shown: 0 } },
      },
      { status: 200, body: { status: 'ok', mode: 'commit', result: { created: 2, merged: 1, skipped: 0 } } }
    );
    const preview = await previewImportAction({ content: '- a\n- b', fileName: 'a.md' });
    expect(preview).toMatchObject({ ok: true, message: '2 to add, 1 already known, 0 skipped.' });
    expect((await commitImportAction({ content: '- a\n- b', fileName: 'a.md' })).message).toBe('Imported: 2 added, 1 merged into existing, 0 skipped.');
    expect(calls.map((call) => (call.body as { mode: string }).mode)).toEqual(['preview', 'commit']);
  });

  it('report why a review step stopped', async () => {
    answers.push({ status: 200, body: { status: 'ok', total: 4, usage: [], step: { status: 'limit', remaining: 4 } } });
    expect(await reviewStepAction({ workspace: 'app' })).toMatchObject({
      ok: false,
      status: 'limit',
      remaining: 4,
      total: 4,
      message: 'The daily LLM limit is reached. Raise it in Settings → Memory or try tomorrow.',
    });
  });
});
