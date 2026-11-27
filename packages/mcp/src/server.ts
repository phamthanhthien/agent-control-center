import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  findRoot,
  generateRepoRules,
  getConstitution,
  getPrompt,
  getRules,
  getSkill,
  getWorkflow,
  listPrompts,
  readResource,
  resumeContextTool,
  saveHandoffTool,
  scopedRegistry,
  searchContent,
  type Scope,
  syncStatus,
  workflowStatus,
} from './tools.js';
import { recordCall } from './telemetry.js';

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

export function createServer(root: string, cwd: string = process.cwd(), scope: Scope = {}): McpServer {
  const server = new McpServer({ name: 'acc', version: '0.0.0' });
  const baseRegister = server.registerTool.bind(server) as (
    name: string,
    config: unknown,
    handler: (args: Record<string, unknown>) => Promise<unknown>
  ) => unknown;
  // Every ACC tool is logged to mcp_calls with the client from `initialize` (spec-phase1 §12).
  (server as unknown as { registerTool: typeof baseRegister }).registerTool = (name, config, handler) =>
    baseRegister(name, config, async (args: Record<string, unknown>) => {
      const started = Date.now();
      const result = await handler(args);
      const client = server.server.getClientVersion();
      let parsed: unknown;
      try {
        parsed = JSON.parse((result as { content: { text: string }[] }).content[0]?.text ?? 'null');
      } catch {
        parsed = null;
      }
      recordCall({
        tool: name,
        args,
        result: parsed,
        clientName: client?.name,
        clientVersion: client?.version,
        cwd,
        durationMs: Date.now() - started,
        ts: started,
      });
      return result;
    });
  server.registerTool(
    'get_rules',
    {
      description: 'Rules that apply to a file. Bodies are omitted for always-on rules.',
      inputSchema: { path: z.string().optional(), tags: z.array(z.string()).optional(), target: z.string().optional() },
    },
    async (args) => text(getRules(root, args, scope))
  );
  server.registerTool('get_skill', { description: 'One skill by id.', inputSchema: { id: z.string() } }, async (args) => text(getSkill(root, args.id, scope)));
  server.registerTool('search', { description: 'Search the registry.', inputSchema: { query: z.string(), kind: z.string().optional() } }, async (args) =>
    text(searchContent(root, args.query, args.kind, scope))
  );
  server.registerTool('list_prompts', { description: 'Prompt and skill ids.', inputSchema: {} }, async () => text(listPrompts(root, scope)));
  server.registerTool('get_prompt', { description: 'One prompt or skill body.', inputSchema: { id: z.string() } }, async (args) =>
    text(getPrompt(root, args.id, scope))
  );
  server.registerTool('sync_status', { description: 'Managed files and live drift for synced workspaces.', inputSchema: {} }, async () =>
    text(await syncStatus(root))
  );
  server.registerTool('get_workflow', { description: 'Workflow steps and skills.', inputSchema: {} }, async () => text(getWorkflow(root)));
  server.registerTool(
    'workflow_status',
    { description: 'Spec Kit stage of each feature in this repo and the one the git branch points at.', inputSchema: {} },
    async () => text(workflowStatus(cwd))
  );
  server.registerTool(
    'resume_context',
    {
      description:
        'Handoff of the current repo and git branch: goal, what was done, decisions, next step, changed files, failed commands and whether the last session was cut off. Call it first in a new session, before doing anything.',
      inputSchema: { branch: z.string().optional(), spec: z.string().optional() },
    },
    async (args) => text(resumeContextTool(cwd, scope, args))
  );
  server.registerTool(
    'save_handoff',
    {
      description:
        'Save the handoff of the current repo and branch for the next session, which may be another account or tool. Call it when a task ends, or when the user says "bàn giao" or "handoff". Short plain text, no secrets.',
      inputSchema: {
        goal: z.string().optional(),
        done: z.string().optional(),
        decisions: z.string().optional(),
        next: z.string().optional(),
        notes: z.string().optional(),
      },
    },
    async (args) => text(saveHandoffTool(cwd, scope, args, server.server.getClientVersion()?.name))
  );
  server.registerTool(
    'generate_repo_rules',
    {
      description:
        'Facts, constitution headings, existing project rules, a rule template and writing instructions for one workspace. Use it to draft registry/project/<workspace>/*.md rules.',
      inputSchema: { workspace: z.string() },
    },
    async (args) => text(generateRepoRules(root, String(args.workspace)))
  );
  server.registerTool('get_constitution', { description: 'Spec Kit constitution template.', inputSchema: {} }, async () => text(getConstitution(root)));
  const registry = scopedRegistry(root, scope);
  for (const rule of registry.rules) {
    const uri = `acc://rules/${rule.id}`;
    server.registerResource(rule.id, uri, { description: rule.title, mimeType: 'text/markdown' }, async (resourceUri) => {
      const body = readResource(root, uri, scope);
      return { contents: [{ uri: resourceUri.href, mimeType: 'text/markdown', text: 'text' in body ? body.text : body.error }] };
    });
  }
  for (const skill of registry.skills) {
    const uri = `acc://skills/${skill.name}`;
    server.registerResource(skill.name, uri, { description: skill.description, mimeType: 'text/markdown' }, async (resourceUri) => {
      const body = readResource(root, uri, scope);
      return { contents: [{ uri: resourceUri.href, mimeType: 'text/markdown', text: 'text' in body ? body.text : body.error }] };
    });
  }
  server.registerResource('constitution', 'acc://constitution', { description: 'Spec Kit constitution', mimeType: 'text/markdown' }, async (resourceUri) => {
    const body = readResource(root, 'acc://constitution');
    return { contents: [{ uri: resourceUri.href, mimeType: 'text/markdown', text: 'text' in body ? body.text : body.error }] };
  });
  server.registerPrompt(
    'generate_repo_rules',
    { description: 'Draft repo-specific rules for one workspace from scanned facts.', argsSchema: { workspace: z.string() } },
    async (args) => ({ messages: [{ role: 'user', content: { type: 'text', text: JSON.stringify(generateRepoRules(root, String(args.workspace))) } }] })
  );
  for (const prompt of listPrompts(root, scope).prompts) {
    server.registerPrompt(prompt.id, { description: prompt.description || prompt.title }, async () => ({
      messages: [{ role: 'user', content: { type: 'text', text: JSON.stringify(getPrompt(root, prompt.id, scope)) } }],
    }));
  }
  return server;
}

export async function serveStdio(start = process.cwd(), scope: Scope = {}): Promise<void> {
  const server = createServer(findRoot(start), process.cwd(), scope);
  await server.connect(new StdioServerTransport());
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry.endsWith(`${path.sep}index.js`) || entry.endsWith(`${path.sep}server.js`)) {
  const flag = process.argv.indexOf('--workspace');
  const workspaceId = flag > -1 ? process.argv[flag + 1] : undefined;
  serveStdio(process.cwd(), workspaceId ? { workspaceId } : {}).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
