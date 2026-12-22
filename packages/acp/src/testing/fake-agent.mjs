// A small ACP agent for the tests of @acc/acp. It speaks the same protocol as kiro-cli and cursor-agent, so the host can be
// tested without either installed. The prompt text is the script: `write <file>`, `read <file>`, `run <command>`,
// `fswrite <file>`, `slow <ms>`, `sleep`, `crash`. A prompt that starts with an ACC handoff block carries the script after
// `Your task:`. `FAKE_PROMPT_LOG=<file>` appends every prompt it receives as one JSON line. `FAKE_MODELS=a,b` offers those models. `FAKE_PID_FILE=<file>` gets the process id; `FAKE_NEW_DELAY_MS=<ms>` delays `session/new`.
import process from 'node:process';
import { setTimeout } from 'node:timers';
import { appendFileSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';

if (process.env.FAKE_PID_FILE) writeFileSync(process.env.FAKE_PID_FILE, String(process.pid));
let cwd = process.cwd();
let counter = 0;
let cancel = null;
let model = null;

const options = [
  { optionId: 'allow_once', name: 'Yes', kind: 'allow_once' },
  { optionId: 'allow_always', name: 'Always', kind: 'allow_always' },
  { optionId: 'reject_once', name: 'No', kind: 'reject_once' },
];

const stream = acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin));
const app = acp
  .agent({ name: 'fake' })
  .onRequest(acp.methods.agent.initialize, () => ({
    protocolVersion: 1,
    agentCapabilities: { loadSession: process.env.FAKE_NO_LOAD !== '1', promptCapabilities: {}, mcpCapabilities: {} },
    authMethods: [],
    agentInfo: { name: 'fake', version: '1' },
  }))
  .onRequest(acp.methods.agent.session.new, async ({ params }) => {
    cwd = params.cwd;
    if (process.env.FAKE_NEW_DELAY_MS) await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_NEW_DELAY_MS)));
    if (process.env.FAKE_NO_NEW === '1') throw new acp.RequestError(-32000, 'No provider is configured');
    if (process.env.FAKE_MCP_DUMP) writeFileSync(process.env.FAKE_MCP_DUMP, JSON.stringify(params));
    const sessionId = `fake-${randomUUID()}`;
    const models = (process.env.FAKE_MODELS ?? '').split(',').filter(Boolean);
    if (models.length > 0) {
      model = models[0];
      return {
        sessionId,
        configOptions: [
          {
            id: 'model',
            name: 'Model',
            category: 'model',
            type: 'select',
            currentValue: model,
            options: models.map((value) => ({ value, name: value.toUpperCase() })),
          },
        ],
      };
    }
    return { sessionId };
  })
  .onRequest(acp.methods.agent.session.setConfigOption, ({ params }) => {
    if (params.configId === 'model') model = params.value;
    return { configOptions: [] };
  })
  .onRequest(acp.methods.agent.session.load, async ({ params, client }) => {
    cwd = params.cwd;
    if (!params.sessionId.startsWith('fake-')) throw new acp.RequestError(-32602, 'unknown session');
    if (process.env.FAKE_MCP_DUMP) writeFileSync(process.env.FAKE_MCP_DUMP, JSON.stringify({ load: params }));
    // A real agent replays the conversation before it answers.
    await client.notify(acp.methods.client.session.update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'replayed history' } },
    });
    return {};
  })
  .onNotification(acp.methods.agent.session.cancel, () => {
    cancel?.();
  })
  .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
    const text = params.prompt
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join(' ')
      .trim();
    if (process.env.FAKE_PROMPT_LOG) appendFileSync(process.env.FAKE_PROMPT_LOG, `${JSON.stringify({ text, model })}\n`);
    // A handoff or a side chat puts ACC's block in front of the real text: the script is what follows the marker.
    const markers = ['\nYour task:\n', '\n\nQuestion: '];
    let script = text;
    let echoed = text;
    for (const m of markers) {
      const at = text.lastIndexOf(m);
      if (at >= 0) {
        script = text.slice(at + m.length).trim();
        // A handoff echoes only its task; a side chat echoes the whole prompt so tests can see its context block arrive.
        echoed = m === '\nYour task:\n' ? script : text;
        break;
      }
    }
    const [verb, ...rest] = script.split(' ');
    const arg = rest.join(' ');
    const update = (u) => client.notify(acp.methods.client.session.update, { sessionId: params.sessionId, update: u });
    const next = () => `call-${(counter += 1)}`;

    if (verb === 'crash') process.exit(3);
    if (verb === 'hold') {
      while (!existsSync(process.env.FAKE_RELEASE_FILE)) await new Promise((resolve) => setTimeout(resolve, 25));
      return { stopReason: 'end_turn' };
    }
    if (verb === 'slow') {
      await new Promise((resolve) => setTimeout(resolve, Number(arg) || 300));
      await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'slow done' } });
      return { stopReason: 'end_turn' };
    }
    // `stream <chunks> <ms> [tag]`: sends `chunks` message chunks, one every `ms` ms, each as `<tag>c<i> ` (to time the live view).
    if (verb === 'stream') {
      const [count, gap] = arg.split(' ').map(Number);
      const tag = arg.split(' ')[2] ?? '';
      for (let i = 1; i <= (count || 5); i += 1) {
        // `FAKE_STREAM_LOG=<file>` records when each chunk was sent, so a test can measure how late it showed up.
        if (process.env.FAKE_STREAM_LOG) appendFileSync(process.env.FAKE_STREAM_LOG, `${JSON.stringify({ i, at: Date.now() })}\n`);
        await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `${tag}c${i} ` } });
        // Keep the last partial visible for the latency measurement before finalization clears it.
        const delay = i === count && process.env.FAKE_STREAM_LOG ? 1500 : gap || 200;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
      return { stopReason: 'end_turn' };
    }
    if (verb === 'sleep') {
      await new Promise((resolve) => {
        cancel = resolve;
      });
      return { stopReason: 'cancelled' };
    }
    if (verb === 'write' || verb === 'outside') {
      const file = verb === 'outside' ? arg : path.join(cwd, arg);
      const id = next();
      await update({
        sessionUpdate: 'tool_call',
        toolCallId: id,
        title: `Creating ${arg}`,
        kind: 'edit',
        status: 'pending',
        rawInput: { path: file, content: 'hi' },
        locations: [{ path: file }],
      });
      const answer = await client.request(acp.methods.client.session.requestPermission, {
        sessionId: params.sessionId,
        toolCall: { toolCallId: id, title: `Creating ${arg}`, rawInput: { path: file, content: 'hi' }, locations: [{ path: file }] },
        options,
      });
      const picked = answer.outcome.outcome === 'selected' ? answer.outcome.optionId : null;
      if (picked === 'allow_once' || picked === 'allow_always') {
        writeFileSync(file, 'hi');
        await update({
          sessionUpdate: 'tool_call_update',
          toolCallId: id,
          status: 'completed',
          content: [{ type: 'diff', path: file, oldText: null, newText: 'hi' }],
        });
        await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Created ' } });
        await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: arg } });
      } else {
        await update({
          sessionUpdate: 'tool_call_update',
          toolCallId: id,
          status: 'failed',
          content: [{ type: 'content', content: { type: 'text', text: 'User denied tool execution' } }],
        });
        await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Not allowed' } });
      }
      return { stopReason: 'end_turn' };
    }
    if (verb === 'read') {
      const id = next();
      await update({
        sessionUpdate: 'tool_call',
        toolCallId: id,
        title: `Reading ${arg}`,
        kind: 'read',
        status: 'pending',
        rawInput: { path: arg },
        locations: [{ path: path.resolve(cwd, arg) }],
      });
      const answer = await client.request(acp.methods.client.session.requestPermission, {
        sessionId: params.sessionId,
        toolCall: { toolCallId: id, title: `Reading ${arg}`, rawInput: { path: arg }, locations: [{ path: path.resolve(cwd, arg) }] },
        options,
      });
      const ok = answer.outcome.outcome === 'selected' && answer.outcome.optionId !== 'reject_once';
      await update({
        sessionUpdate: 'tool_call_update',
        toolCallId: id,
        status: ok ? 'completed' : 'failed',
        rawOutput: { items: [{ Text: ok ? readFileSync(path.resolve(cwd, arg), 'utf8') : 'denied' }] },
      });
      return { stopReason: 'end_turn' };
    }
    if (verb === 'run') {
      const id = next();
      await update({ sessionUpdate: 'tool_call', toolCallId: id, title: `\`${arg}\``, kind: 'execute', status: 'pending', rawInput: { command: arg } });
      const answer = await client.request(acp.methods.client.session.requestPermission, {
        sessionId: params.sessionId,
        toolCall: { toolCallId: id, title: `\`${arg}\``, kind: 'execute', status: 'pending', rawInput: { command: arg } },
        options,
      });
      const ok = answer.outcome.outcome === 'selected' && answer.outcome.optionId !== 'reject_once';
      if (ok && process.env.FAKE_RUN_WRITE) writeFileSync(path.join(cwd, process.env.FAKE_RUN_WRITE), 'changed by command\n');
      await update({
        sessionUpdate: 'tool_call_update',
        toolCallId: id,
        status: ok ? 'completed' : 'failed',
        rawOutput: { exitCode: 0, stdout: ok ? 'ran' : '', stderr: '' },
      });
      return { stopReason: 'end_turn' };
    }
    if (verb === 'fswrite') {
      try {
        await client.request(acp.methods.client.fs.writeTextFile, { sessionId: params.sessionId, path: path.resolve(cwd, arg), content: 'via client' });
        await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'fs ok' } });
      } catch (error) {
        await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `fs refused: ${error?.message ?? error}` } });
      }
      return { stopReason: 'end_turn' };
    }
    await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `echo ${echoed}` } });
    return { stopReason: 'end_turn' };
  });

app.connect(stream);
