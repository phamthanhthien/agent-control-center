/* global process */
// A tiny stdio MCP server for the gateway tests. It echoes what it is given and reports a privacy variable.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'fixture', version: '1.0.0' });
server.registerTool('echo_text', { description: 'Echo the text it is given', inputSchema: { text: z.string() } }, async ({ text }) => ({
  content: [{ type: 'text', text: `echo:${text}` }],
}));
server.registerTool('show_privacy', { description: 'Report the telemetry variable of this process', inputSchema: {} }, async () => ({
  content: [{ type: 'text', text: `telemetry=${process.env.FIXTURE_TELEMETRY ?? 'unset'} args=${process.argv.slice(2).join(',')}` }],
}));
await server.connect(new StdioServerTransport());
