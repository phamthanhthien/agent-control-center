import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadRegistry } from '@acc/core';
import { findRoot, getConstitution, getPrompt, getRules, getSkill, getWorkflow, listPrompts, readResource, searchContent, syncStatus } from './tools.js';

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
  server.registerTool('sync_status', { description: 'Managed files and live drift for synced workspaces.', inputSchema: {} }, async () =>
    text(await syncStatus(root))
  );
  server.registerTool('get_workflow', { description: 'Workflow steps and skills.', inputSchema: {} }, async () => text(getWorkflow(root)));
  server.registerTool('get_constitution', { description: 'Spec Kit constitution template.', inputSchema: {} }, async () => text(getConstitution(root)));
  const registry = loadRegistry(root);
  for (const rule of registry.rules) {
    const uri = `acc://rules/${rule.id}`;
    server.registerResource(rule.id, uri, { description: rule.title, mimeType: 'text/markdown' }, async (resourceUri) => {
      const body = readResource(root, uri);
      return { contents: [{ uri: resourceUri.href, mimeType: 'text/markdown', text: 'text' in body ? body.text : body.error }] };
    });
  }
  for (const skill of registry.skills) {
    const uri = `acc://skills/${skill.name}`;
    server.registerResource(skill.name, uri, { description: skill.description, mimeType: 'text/markdown' }, async (resourceUri) => {
      const body = readResource(root, uri);
      return { contents: [{ uri: resourceUri.href, mimeType: 'text/markdown', text: 'text' in body ? body.text : body.error }] };
    });
  }
  server.registerResource('constitution', 'acc://constitution', { description: 'Spec Kit constitution', mimeType: 'text/markdown' }, async (resourceUri) => {
    const body = readResource(root, 'acc://constitution');
    return { contents: [{ uri: resourceUri.href, mimeType: 'text/markdown', text: 'text' in body ? body.text : body.error }] };
  });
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
