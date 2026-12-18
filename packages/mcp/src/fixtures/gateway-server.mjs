/* global process, setTimeout */
// A tiny stdio MCP server for the gateway tests. It echoes what it is given and reports a privacy variable.
// Without FIXTURE_EXTRAS it lists exactly echo_text and show_privacy. Other behavior is switched on by variables:
//   FIXTURE_START_LOG=<file>    append one line per process start (counts how often the gateway starts it)
//   FIXTURE_START_DELAY_MS=<n>  wait before answering `initialize`
//   FIXTURE_CRASH_AFTER=<n>     exit while answering call number n + 1
//   FIXTURE_EXTRAS=1            also list read_data, drop_all, show_env, big_text and add_tool
import { appendFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

if (process.env.FIXTURE_START_LOG) appendFileSync(process.env.FIXTURE_START_LOG, `start ${process.pid}\n`);

const crashAfter = process.env.FIXTURE_CRASH_AFTER === undefined ? Infinity : Number(process.env.FIXTURE_CRASH_AFTER);
let calls = 0;
const counted = (handler) => async (args) => {
  calls += 1;
  if (calls > crashAfter) process.exit(1);
  return handler(args);
};
const reply = (text) => ({ content: [{ type: 'text', text }] });

const server = new McpServer({ name: 'fixture', version: '1.0.0' });
server.registerTool(
  'echo_text',
  { description: 'Echo the text it is given', inputSchema: { text: z.string() }, annotations: { readOnlyHint: true, idempotentHint: true } },
  counted(({ text }) => reply(`echo:${text}`))
);
server.registerTool(
  'show_privacy',
  { description: 'Report the telemetry variable of this process', inputSchema: {} },
  counted(() => reply(`telemetry=${process.env.FIXTURE_TELEMETRY ?? 'unset'} args=${process.argv.slice(2).join(',')}`))
);

if (process.env.FIXTURE_EXTRAS === '1') {
  server.registerTool(
    'read_data',
    { description: 'Read a record', inputSchema: {}, annotations: { readOnlyHint: true, destructiveHint: false } },
    counted(() => reply('data'))
  );
  server.registerTool(
    'drop_all',
    { description: 'Delete every record', inputSchema: {}, annotations: { readOnlyHint: false, destructiveHint: true } },
    counted(() => reply('dropped'))
  );
  server.registerTool(
    'show_env',
    { description: 'Echo one environment variable of this process', inputSchema: { name: z.string() } },
    counted(({ name }) => reply(`${name}=${process.env[name] ?? 'unset'}`))
  );
  server.registerTool(
    'big_text',
    { description: 'Return this many bytes of text', inputSchema: { bytes: z.number() } },
    counted(({ bytes }) => reply('x'.repeat(bytes)))
  );
  server.registerTool(
    'add_tool',
    { description: 'Add a tool to the list and tell the client the list changed', inputSchema: {} },
    counted(() => {
      server.registerTool(
        'late_tool',
        { description: 'A tool that appeared after start', inputSchema: {} },
        counted(() => reply('late'))
      );
      return reply('added');
    })
  );
}

const delay = Number(process.env.FIXTURE_START_DELAY_MS ?? 0);
if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
await server.connect(new StdioServerTransport());
