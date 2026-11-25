import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { findRoot, getPrompt, getRules, getSkill, listPrompts, searchContent } from './tools.js';

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

export function createServer(root: string): McpServer {
  const server = new McpServer({ name: 'acc', version: '0.0.0' });
  server.registerTool(
    'get_rules',
    {
      description: 'Rules that apply to a file. Bodies are omitted for always-on rules.',
      inputSchema: { path: z.string().optional(), tags: z.array(z.string()).optional(), target: z.string().optional() },
    },
    async (args) => text(getRules(root, args))
  );
  server.registerTool('get_skill', { description: 'One skill by id.', inputSchema: { id: z.string() } }, async (args) => text(getSkill(root, args.id)));
  server.registerTool('search', { description: 'Search the registry.', inputSchema: { query: z.string(), kind: z.string().optional() } }, async (args) =>
    text(searchContent(root, args.query, args.kind))
  );
  server.registerTool('list_prompts', { description: 'Prompt and skill ids.', inputSchema: {} }, async () => text(listPrompts(root)));
  server.registerTool('get_prompt', { description: 'One prompt or skill body.', inputSchema: { id: z.string() } }, async (args) =>
    text(getPrompt(root, args.id))
  );
  for (const prompt of listPrompts(root).prompts) {
    server.registerPrompt(prompt.id, { description: prompt.description || prompt.title }, async () => ({
      messages: [{ role: 'user', content: { type: 'text', text: JSON.stringify(getPrompt(root, prompt.id)) } }],
    }));
  }
  return server;
}

export async function serveStdio(start = process.cwd()): Promise<void> {
  const server = createServer(findRoot(start));
  await server.connect(new StdioServerTransport());
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry.endsWith(`${path.sep}index.js`) || entry.endsWith(`${path.sep}server.js`)) {
  serveStdio().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
