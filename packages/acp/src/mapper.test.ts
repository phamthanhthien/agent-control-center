import { describe, expect, it } from 'vitest';
import type { AcpToolStep } from '@acc/db';
import { PARTIAL_MS, UpdateMapper, outputText, type UpdateLike } from './mapper.js';

function setup() {
  const log: string[] = [];
  const tools: AcpToolStep[] = [];
  let clock = 1000;
  const mapper = new UpdateMapper(
    {
      reply: (text) => log.push(`reply:${text}`),
      thought: (text) => log.push(`thought:${text}`),
      toolStart: (step) => log.push(`start:${step.name}`),
      tool: (step) => {
        log.push(`tool:${step.name}:${step.ok}`);
        tools.push(step);
      },
    },
    () => (clock += 10)
  );
  return { mapper, log, tools };
}

const chunk = (text: string, kind = 'agent_message_chunk'): UpdateLike => ({ sessionUpdate: kind, content: { type: 'text', text } });

describe('UpdateMapper messages', () => {
  it('joins message chunks into one reply, written when the turn ends', () => {
    const { mapper, log } = setup();
    for (const part of ['M', 'ình đã', ' tạo file']) mapper.update(chunk(part));
    expect(log).toEqual([]);
    mapper.endTurn();
    expect(log).toEqual(['reply:Mình đã tạo file']);
  });

  it('writes the text before a tool call and keeps thoughts apart from replies', () => {
    const { mapper, log } = setup();
    mapper.update(chunk('thinking', 'agent_thought_chunk'));
    mapper.update(chunk('I will edit'));
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Edit', kind: 'edit', status: 'pending' });
    expect(log).toEqual(['thought:thinking', 'reply:I will edit', 'start:Edit']);
  });

  it('writes a plan once and not again when it has not changed', () => {
    const { mapper, log } = setup();
    const plan: UpdateLike = { sessionUpdate: 'plan', entries: [{ content: 'Write the test', status: 'pending' }] };
    mapper.update(plan);
    mapper.update(plan);
    mapper.update({ sessionUpdate: 'plan', entries: [{ content: 'Write the test', status: 'completed' }] });
    expect(log).toEqual(['thought:Plan\n- [pending] Write the test', 'thought:Plan\n- [completed] Write the test']);
  });

  it('passes a usage_update with a cost on, and ignores one without the numbers', () => {
    const seen: unknown[] = [];
    const mapper = new UpdateMapper({ reply: () => {}, thought: () => {}, tool: () => {}, usage: (u) => seen.push(u) }, () => 1);
    mapper.update({ sessionUpdate: 'usage_update', used: 500, size: 1000, cost: { amount: 0.12, currency: 'USD' } });
    mapper.update({ sessionUpdate: 'usage_update', used: 600, size: 1000 });
    mapper.update({ sessionUpdate: 'usage_update' });
    expect(seen).toEqual([
      { used: 500, size: 1000, cost: { amount: 0.12, currency: 'USD' } },
      { used: 600, size: 1000, cost: null },
    ]);
  });

  it('ignores updates it does not record', () => {
    const { mapper, log } = setup();
    mapper.update({ sessionUpdate: 'available_commands_update' });
    mapper.update({ sessionUpdate: 'usage_update' });
    mapper.update({ sessionUpdate: 'session_info_update', title: 'x' });
    mapper.update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'replayed' } });
    mapper.endTurn();
    expect(log).toEqual([]);
  });
});

describe('UpdateMapper running calls', () => {
  it('shows a call when it starts, once, and writes its end after', () => {
    const { mapper, log } = setup();
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Run ls', kind: 'execute', status: 'pending', rawInput: { command: 'ls' } });
    mapper.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'in_progress' });
    expect(log).toEqual(['start:Run ls']);
    mapper.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', rawOutput: { exitCode: 0, stdout: 'a', stderr: '' } });
    expect(log).toEqual(['start:Run ls', 'tool:Run ls:true']);
  });

  it('does not start a call that already ended in its first update', () => {
    const { mapper, log } = setup();
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 'c2', title: 'Read', kind: 'read', status: 'completed' });
    expect(log).toEqual(['tool:Read:true']);
  });
});

describe('UpdateMapper tool calls', () => {
  it('writes a Kiro edit once, when it completes, with its diff', () => {
    const { mapper, tools } = setup();
    mapper.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'k1',
      title: 'Creating hello.txt',
      kind: 'edit',
      content: [{ type: 'diff', path: '/w/hello.txt', oldText: null, newText: 'hi' }],
      rawInput: { command: 'create', path: 'hello.txt', content: 'hi' },
      _meta: { kiro: { toolName: 'write' } },
    } as UpdateLike);
    expect(tools).toHaveLength(0);
    mapper.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'k1',
      status: 'completed',
      rawOutput: { items: [{ Text: 'Successfully created /w/hello.txt (1 lines).' }] },
    });
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ id: 'k1', name: 'write', kind: 'edit', ok: true, output: 'Successfully created /w/hello.txt (1 lines).' });
    expect(tools[0]?.diffs).toEqual([{ path: '/w/hello.txt', oldText: null, newText: 'hi' }]);
  });

  it('writes a Cursor shell call with its command and exit status', () => {
    const { mapper, tools } = setup();
    mapper.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'c1',
      title: '`echo hi > out.txt`',
      kind: 'execute',
      status: 'pending',
      rawInput: { command: 'echo hi > out.txt' },
    });
    mapper.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'in_progress' });
    mapper.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', rawOutput: { exitCode: 0, stdout: '', stderr: '' } });
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ kind: 'execute', command: 'echo hi > out.txt', ok: true });
    expect(tools[0]?.output).toBe('exit status: 0\n');
  });

  it('counts a non-zero exit as a failure even when the tool says completed', () => {
    const { mapper, tools } = setup();
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 'c2', title: 'false', kind: 'execute', rawInput: { command: 'false' } });
    mapper.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c2', status: 'completed', rawOutput: { exitCode: 1, stdout: '', stderr: 'boom' } });
    expect(tools[0]?.ok).toBe(false);
    expect(tools[0]?.output).toContain('boom');
  });

  it("writes a failed call and keeps the agent's text", () => {
    const { mapper, tools } = setup();
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 'f1', title: 'write', kind: 'edit' });
    mapper.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'f1',
      status: 'failed',
      content: [{ type: 'content', content: { type: 'text', text: 'User denied tool execution' } }],
    });
    expect(tools[0]).toMatchObject({ ok: false, output: 'User denied tool execution' });
  });

  it('writes a call that never ended as failed when the turn ends', () => {
    const { mapper, tools } = setup();
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 'p1', title: 'Search', kind: 'search' });
    mapper.endTurn();
    expect(tools[0]).toMatchObject({ id: 'p1', ok: false });
    mapper.endTurn();
    expect(tools).toHaveLength(1);
  });

  it('does not write a call twice when more updates follow its end', () => {
    const { mapper, tools } = setup();
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 'd1', title: 'x', kind: 'read', status: 'completed' });
    mapper.update({ sessionUpdate: 'tool_call_update', toolCallId: 'd1', status: 'completed' });
    expect(tools).toHaveLength(1);
  });

  it('treats an update for a call it never saw as its start', () => {
    const { mapper, tools } = setup();
    mapper.update({ sessionUpdate: 'tool_call_update', toolCallId: 'n1', title: 'Late', kind: 'read', status: 'completed' });
    expect(tools).toHaveLength(1);
  });

  it('keeps the first raw input when a later update only sends an empty one', () => {
    const { mapper } = setup();
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 'r1', title: 'Edit', kind: 'edit', rawInput: { path: '/w/a.ts' } });
    mapper.update({ sessionUpdate: 'tool_call_update', toolCallId: 'r1', rawInput: {} });
    expect(mapper.info('r1').paths).toEqual(['/w/a.ts']);
  });
});

describe('UpdateMapper with Hermes updates', () => {
  it('writes a terminal call whose result is a JSON string, with its exit status', () => {
    const { mapper, tools } = setup();
    mapper.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'h1',
      title: 'terminal: pnpm test',
      kind: 'execute',
      status: 'pending',
      rawInput: { command: 'pnpm test' },
    });
    mapper.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'h1',
      status: 'completed',
      rawOutput: JSON.stringify({ output: 'FAIL a.test.ts', exit_code: 1 }),
    });
    expect(tools[0]).toMatchObject({ kind: 'execute', command: 'pnpm test', ok: false });
    expect(tools[0]?.output).toBe('exit status: 1\nFAIL a.test.ts');
  });

  it('writes a write_file call with its diff, and keeps a JSON string without an exit code as text', () => {
    const { mapper, tools } = setup();
    mapper.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'h2',
      title: 'write: src/a.ts',
      kind: 'edit',
      locations: [{ path: '/w/src/a.ts' }],
      content: [{ type: 'diff', path: '/w/src/a.ts', oldText: null, newText: 'export const a = 1;\n' }],
      rawInput: { path: '/w/src/a.ts', content: 'export const a = 1;\n' },
    });
    mapper.update({ sessionUpdate: 'tool_call_update', toolCallId: 'h2', status: 'completed', rawOutput: '{"bytes_written": 20}' });
    expect(tools[0]).toMatchObject({ kind: 'edit', ok: true, output: '{"bytes_written": 20}' });
    expect(tools[0]?.diffs).toEqual([{ path: '/w/src/a.ts', oldText: null, newText: 'export const a = 1;\n' }]);
  });
});

describe('UpdateMapper.info', () => {
  it('gives the policy the kind of a call whose permission request carries none', () => {
    const { mapper } = setup();
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 'k9', title: 'Creating a.txt', kind: 'edit', locations: [{ path: 'a.txt' }] });
    const info = mapper.info('k9', { title: 'Creating a.txt', rawInput: { path: 'a.txt', content: 'x' } });
    expect(info).toMatchObject({ kind: 'edit', title: 'Creating a.txt', paths: ['a.txt'] });
  });

  it('does not read the command field of a file tool as a command line', () => {
    const { mapper } = setup();
    mapper.update({ sessionUpdate: 'tool_call', toolCallId: 'k8', title: 'Creating a.txt', kind: 'edit', rawInput: { command: 'create', path: 'a.txt' } });
    expect(mapper.info('k8').command).toBeNull();
  });

  it('falls back to the request when the call was never seen', () => {
    const { mapper } = setup();
    expect(mapper.info('zz', { kind: 'execute', rawInput: { command: 'ls' } })).toMatchObject({ kind: 'execute', command: 'ls' });
    expect(mapper.info('zz').kind).toBe('other');
  });
});

describe('outputText', () => {
  it('reads Kiro items, Cursor shell output, plain strings and unknown objects', () => {
    expect(outputText({ items: [{ Text: 'a' }, { Text: 'b' }] }).text).toBe('a\nb');
    expect(outputText({ exitCode: 2, stdout: 'out', stderr: 'err' })).toEqual({ text: 'exit status: 2\nout\nerr', exitCode: 2 });
    expect(outputText('plain').text).toBe('plain');
    expect(outputText({ other: 1 }).text).toBe('{"other":1}');
    expect(outputText(undefined)).toEqual({});
    expect(outputText('{"output":"ok","exit_code":0}')).toEqual({ text: 'exit status: 0\nok', exitCode: 0 });
    expect(outputText('{not json')).toEqual({ text: '{not json' });
    expect(outputText('{"output":"no exit code"}').text).toBe('{"output":"no exit code"}');
  });
});

describe('UpdateMapper partial text', () => {
  function withPartials(partialMs = 80) {
    const parts: string[] = [];
    const finals: string[] = [];
    let clock = 1000;
    const mapper = new UpdateMapper(
      {
        reply: (text) => finals.push(text),
        thought: (text) => finals.push(`t:${text}`),
        partial: (kind, text) => parts.push(`${kind}:${text}`),
        tool: () => {},
      },
      () => clock,
      partialMs
    );
    return { mapper, parts, finals, tick: (ms: number) => (clock += ms) };
  }

  it('sends the text so far at most once per window and the final text once', () => {
    const { mapper, parts, finals, tick } = withPartials();
    mapper.update(chunk('a'));
    expect(parts).toEqual(['reply:a']);
    tick(10);
    mapper.update(chunk('b'));
    expect(parts).toEqual(['reply:a']);
    tick(100);
    mapper.update(chunk('c'));
    expect(parts).toEqual(['reply:a', 'reply:abc']);
    mapper.endTurn();
    expect(finals).toEqual(['abc']);
  });

  it('sends the held text when the window is over', async () => {
    const { mapper, parts } = withPartials(20);
    mapper.update(chunk('a'));
    mapper.update(chunk('b'));
    expect(parts).toEqual(['reply:a']);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(parts).toEqual(['reply:a', 'reply:ab']);
  });

  it('saves a streaming reply at most every 250 ms by default', () => {
    expect(PARTIAL_MS).toBe(250);
    const parts: string[] = [];
    let clock = 1000;
    const mapper = new UpdateMapper({ reply: () => {}, thought: () => {}, partial: (_kind, text) => parts.push(text), tool: () => {} }, () => clock);
    mapper.update(chunk('a'));
    for (const piece of ['b', 'c', 'd']) {
      clock += 60;
      mapper.update(chunk(piece));
    }
    expect(parts).toEqual(['a']);
    clock += 100;
    mapper.update(chunk('e'));
    expect(parts).toEqual(['a', 'abcde']);
  });

  it('writes the final text once when the turn ends before the window is over', () => {
    const { mapper, parts, finals } = withPartials(PARTIAL_MS);
    mapper.update(chunk('a'));
    mapper.update(chunk('b'));
    mapper.endTurn();
    expect(parts).toEqual(['reply:a']);
    expect(finals).toEqual(['ab']);
  });
});
