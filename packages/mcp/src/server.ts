import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  findContent,
  findRoot,
  generateRepoRules,
  getAgent,
  getConstitution,
  getPrompt,
  getRules,
  getSkill,
  getSkills,
  getWorkflow,
  listPrompts,
  readResource,
  resolveRepoContext,
  scopedRegistry,
  type RepoContext,
  searchContent,
  type Scope,
  syncStatus,
  workflowStatus,
} from './tools.js';
import { findArgsOf } from './find-args.js';
import { annotationsOf } from './annotations.js';
import { createGateway, gatewayToolsVia, serverDefOf, type Gateway } from './gateway/tools.js';
import { findReposVia, memoryForgetVia, memorySaveVia, memorySearchVia, recordCallVia, resumeContextVia, saveHandoffVia } from './via-server.js';
import { recordCorrectionTool, type RecordCorrectionArgs } from './corrections.js';
import { childToolEnv, getSessionResultTool, listChildSessionsTool, listTeamRolesTool, sendToSessionTool, startSessionTool } from './children.js';
import { mcpRunManager, readRunOutputTool, runCommandTool, runToolEnv } from './runs.js';

/** The record_correction call that follows a fetch of the correct prompt within this time came from that prompt. */
const CORRECT_PROMPT_WINDOW_MS = 10 * 60_000;

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

/** Per-request scope. `workspaceId` (or `fixed`) pins it; otherwise the repo is worked out from the MCP roots, then the process folder. */
type ContextOf = () => Promise<RepoContext>;

/** First `file://` root the client reports, or null. Clients without the roots capability, or that answer slowly, give null. */
async function clientRoot(server: McpServer): Promise<string | null> {
  if (!server.server.getClientCapabilities()?.roots) return null;
  try {
    const listed = await Promise.race([server.server.listRoots(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500))]);
    const uri = listed?.roots.find((item) => item.uri.startsWith('file://'))?.uri;
    return uri ? fileURLToPath(uri) : null;
  } catch {
    return null;
  }
}

export function createServer(root: string, cwd: string = process.cwd(), scope: Scope = {}): McpServer {
  const server = new McpServer({ name: 'agent-control-center', version: '0.0.0' });
  const fixed = Boolean(scope.workspaceId);
  const context: ContextOf = async () => {
    if (fixed) return { cwd, scope, mode: 'repo' };
    return resolveRepoContext((await clientRoot(server)) ?? cwd);
  };
  const baseRegister = server.registerTool.bind(server) as (
    name: string,
    config: unknown,
    handler: (args: Record<string, unknown>) => Promise<unknown>
  ) => unknown;
  type Handler = (args: Record<string, unknown>, ctx: RepoContext) => Promise<unknown>;
  // Every ACC tool is logged to mcp_calls with the client from `initialize`.
  const tool = (name: string, config: object, handler: Handler): unknown =>
    baseRegister(name, { ...config, annotations: annotationsOf(name) }, async (args: Record<string, unknown>) => {
      const started = Date.now();
      const ctx = await context();
      const result = await handler(args, ctx);
      const client = server.server.getClientVersion();
      let parsed: unknown;
      try {
        parsed = JSON.parse((result as { content: { text: string }[] }).content[0]?.text ?? 'null');
      } catch {
        parsed = null;
      }
      // Fire and forget: the agent gets its answer without waiting for the telemetry row.
      void recordCallVia({
        tool: name,
        args,
        result: parsed,
        clientName: client?.name,
        clientVersion: client?.version,
        cwd: ctx.repo ?? ctx.cwd,
        durationMs: Date.now() - started,
        ts: started,
      });
      return result;
    });
  tool(
    'get_rules',
    {
      description: 'Rules that apply to a file. Bodies are omitted for always-on rules, except rules this workspace loads on demand.',
      inputSchema: { path: z.string().optional(), tags: z.array(z.string()).optional(), target: z.string().optional() },
    },
    async (args, ctx) => text(getRules(root, args, ctx.scope))
  );
  tool(
    'get_skill',
    {
      description: 'One skill by id, or up to 5 related skills at once with ids.',
      inputSchema: { id: z.string().optional(), ids: z.array(z.string()).optional() },
    },
    async (args, ctx) => {
      const ids = Array.isArray(args.ids) ? args.ids.filter((item): item is string => typeof item === 'string') : [];
      if (ids.length > 0) return text(getSkills(root, ids, ctx.scope));
      if (typeof args.id !== 'string' || args.id === '') return text({ error: 'Pass id (one skill) or ids (up to 5 skills).' });
      return text(getSkill(root, args.id, ctx.scope));
    }
  );
  tool(
    'search',
    {
      description:
        'Deprecated: use find_skill, find_rule or find_mcp. Search rules, skills and prompts by keyword. Returns up to 20 hits { id, kind, title, description, snippet }, best first, so you can pick one without opening each. Accents are ignored ("thiết kế" = "thiet ke"); optional kind: rule, skill or prompt.',
      inputSchema: { query: z.string(), kind: z.string().optional() },
    },
    async (args, ctx) => text(searchContent(root, String(args.query), typeof args.kind === 'string' ? args.kind : undefined, ctx.scope))
  );
  const findShape = {
    query: z.string().optional(),
    queries: z.array(z.string()).optional(),
    limit: z.number().int().min(1).max(20).optional(),
  };
  tool(
    'find_skill',
    {
      description: 'Find a skill (a how-to) before a task type you have none for. Load it with get_skill.',
      inputSchema: findShape,
    },
    async (args, ctx) => text(findContent(root, 'skill', findArgsOf(args), ctx.scope))
  );
  tool(
    'find_rule',
    {
      description: 'Find a rule by topic (no body). Read the rules for a file with get_rules.',
      inputSchema: { ...findShape, path: z.string().optional() },
    },
    async (args, ctx) => text(findContent(root, 'rule', { ...findArgsOf(args), path: typeof args.path === 'string' ? args.path : undefined }, ctx.scope))
  );
  tool(
    'find_agent',
    {
      description: 'Find an agent role (planner, reviewer...) for a sub-task. Read it with get_agent.',
      inputSchema: findShape,
    },
    async (args, ctx) => text(findContent(root, 'agent', findArgsOf(args), ctx.scope))
  );
  tool(
    'get_agent',
    {
      description: 'One agent role: instructions, model, tools, how to use it here.',
      inputSchema: { id: z.string() },
    },
    async (args, ctx) => text(getAgent(root, String(args.id), ctx.scope, server.server.getClientVersion()?.name))
  );
  tool('list_prompts', { description: 'Prompt and skill ids.', inputSchema: {} }, async (_args, ctx) => text(listPrompts(root, ctx.scope)));
  tool('get_prompt', { description: 'One prompt or skill body.', inputSchema: { id: z.string() } }, async (args, ctx) =>
    text(getPrompt(root, String(args.id), ctx.scope))
  );
  tool('sync_status', { description: 'Managed files and live drift for synced workspaces.', inputSchema: {} }, async (_args, ctx) =>
    text(ctx.mode === 'off' ? { workspaces: [] } : await syncStatus(root))
  );
  tool('get_workflow', { description: 'Workflow steps and skills.', inputSchema: {} }, async () => text(getWorkflow(root)));
  tool(
    'workflow_status',
    { description: 'Spec Kit stage of each feature in this repo and the one the git branch points at.', inputSchema: {} },
    async (_args, ctx) => text(ctx.mode === 'off' ? { workspace: null, branch: null, current: null, features: [] } : workflowStatus(ctx.repo ?? ctx.cwd))
  );
  tool(
    'resume_context',
    {
      description:
        'Handoff of the current repo and git branch: goal, what was done, decisions, next step, changed files, failed commands and whether the last session was cut off, plus the project profile and the memories that fit this work. Call it first in a new session, before doing anything.',
      inputSchema: { branch: z.string().optional(), spec: z.string().optional() },
    },
    async (args, ctx) => text(await resumeContextVia(ctx.cwd, ctx.scope, args, server.server.getClientVersion()?.name))
  );
  tool(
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
    async (args, ctx) => text(await saveHandoffVia(ctx.cwd, ctx.scope, args, server.server.getClientVersion()?.name))
  );
  // Ids of the memories this connection saved: the only ones memory_forget may remove outright.
  const savedByAgent = new Set<string>();
  tool(
    'memory_search',
    {
      description:
        'Search long-term memory: decisions, fixes, conventions and lessons from earlier sessions in any tool. Call it when you hit an error, before an architecture decision, or when working in unfamiliar code. Only confirmed memories are returned unless includePending is true; then a pending one is marked chưa xác nhận. Results carry id, type, status, confidence and source.',
      inputSchema: {
        query: z.string(),
        repo: z.string().optional(),
        type: z.enum(['decision', 'fix', 'convention', 'lesson', 'fact']).optional(),
        limit: z.number().int().optional(),
        includePending: z.boolean().optional(),
      },
    },
    async (args, ctx) => text(await memorySearchVia(ctx.scope, args, server.server.getClientVersion()?.name))
  );
  tool(
    'memory_save',
    {
      description:
        'Save one self-contained sentence (max 300 characters, no secrets) to long-term memory when a decision is made or a hard bug is fixed. type is decision, fix, convention, lesson or fact.',
      inputSchema: {
        text: z.string(),
        type: z.enum(['decision', 'fix', 'convention', 'lesson', 'fact']).optional(),
        scope: z.enum(['repo', 'global']).optional(),
        entities: z.array(z.string()).optional(),
      },
    },
    async (args, ctx) => text(await memorySaveVia(ctx.scope, args, savedByAgent, server.server.getClientVersion()?.name))
  );
  tool(
    'memory_forget',
    {
      description:
        'Forget a memory you saved in this session. For any other memory (also one printed at session start as [mem:<id>], or found by memory_search) it only flags it as wrong or outdated for a person to review. Pass the id or its first 12 characters.',
      inputSchema: { id: z.string() },
    },
    async (args, ctx) => text(await memoryForgetVia(ctx.scope, args, savedByAgent))
  );
  // Set when the `correct` prompt is fetched: the next record_correction of this connection is then stored as `prompt`.
  let correctPromptAt = 0;
  tool(
    'record_correction',
    {
      description:
        'Record that the person corrected you: what you did, what is right instead, and the rule id if a rule covers it. One sentence each, no secrets or code longer than one line. The answer lists the rules the correction falls under.',
      inputSchema: {
        wrong: z.string().max(300),
        right: z.string().max(300),
        ruleId: z.string().optional(),
        paths: z.array(z.string()).max(10).optional(),
      },
    },
    async (args, ctx) => {
      const prompted = Date.now() - correctPromptAt < CORRECT_PROMPT_WINDOW_MS;
      correctPromptAt = 0;
      return text(
        await recordCorrectionTool(root, ctx.scope, args as RecordCorrectionArgs, server.server.getClientVersion()?.name, {
          method: prompted ? 'prompt' : 'tool',
        })
      );
    }
  );
  tool(
    'find_repo',
    {
      description:
        'List the repos registered in ACC with where each one keeps its CodeGraph index. It returns the repo catalog only, not functions or symbols. To find a function, call a CodeGraph tool with the projectPath returned here. Optional query filters by repo id (case-insensitive, partial).',
      inputSchema: { query: z.string().optional() },
    },
    async (args) => text(await findReposVia(typeof args.query === 'string' ? args.query : undefined))
  );
  tool(
    'generate_repo_rules',
    {
      description:
        'Facts, constitution headings, existing project rules, a rule template and writing instructions for one workspace. Use it to draft <ACC_HOME>/project/<workspace>/*.md rules (default ~/.acc/project/<workspace>/).',
      inputSchema: { workspace: z.string() },
    },
    async (args) => text(generateRepoRules(root, String(args.workspace)))
  );
  // One gateway per connection, created on the first call: it keeps the downstream servers warm until the connection ends.
  let gatewayRef: Gateway | null = null;
  const gateway = (): Gateway => (gatewayRef ??= createGateway({ processHooks: true, client: server.server }));
  const previousOnClose = server.server.onclose;
  server.server.onclose = () => {
    previousOnClose?.();
    const open = gatewayRef;
    gatewayRef = null;
    void open?.close();
  };
  const gatewayDefs = async (ctx: RepoContext) => (ctx.scope.off ? [] : (await gatewayToolsVia(root, ctx.scope.workspaceId)).map((def) => serverDefOf(def)));
  const callArgs = { server: z.string(), tool: z.string(), args: z.record(z.string(), z.unknown()).optional() };
  tool(
    'find_mcp',
    {
      description: 'Find a tool of the MCP servers ACC serves here (Figma, GitHub...). Run it with call_tool.',
      inputSchema: {
        query: z.string().optional(),
        queries: z.array(z.string()).optional(),
        limit: z.number().int().min(1).max(20).optional(),
        server: z.string().optional(),
      },
    },
    async (args, ctx) =>
      text(
        await gateway().findMcp(
          await gatewayDefs(ctx),
          {
            query: typeof args.query === 'string' ? args.query : '',
            queries: Array.isArray(args.queries) ? args.queries.filter((item): item is string => typeof item === 'string') : undefined,
            limit: typeof args.limit === 'number' ? args.limit : undefined,
            server: typeof args.server === 'string' ? args.server : undefined,
          },
          ctx.scope.workspaceId
        )
      )
  );
  tool(
    'call_tool',
    {
      description: 'Run a tool found with find_mcp. Tools that change things may need approval.',
      inputSchema: callArgs,
    },
    async (args, ctx) =>
      text(
        await gateway().callTool(
          await gatewayDefs(ctx),
          String(args.server),
          String(args.tool),
          args.args as Record<string, unknown> | undefined,
          ctx.scope.workspaceId
        )
      )
  );
  tool(
    'acc_search_tool',
    {
      description:
        'Deprecated: use find_mcp. Search the tools of large MCP servers that ACC serves for this repo (for example Figma). Words are matched against server, tool name and description. Then call one with acc_call_tool.',
      inputSchema: { query: z.string() },
    },
    async (args, ctx) => text(await gateway().searchLegacy(await gatewayDefs(ctx), String(args.query ?? '')))
  );
  tool(
    'acc_call_tool',
    {
      description: 'Deprecated: use call_tool. Call one tool of a gateway MCP server found with acc_search_tool: server id, tool name and its arguments.',
      inputSchema: callArgs,
    },
    async (args, ctx) =>
      text(
        await gateway().callLegacy(
          await gatewayDefs(ctx),
          String(args.server),
          String(args.tool),
          args.args as Record<string, unknown> | undefined,
          ctx.scope.workspaceId
        )
      )
  );
  // Created on the first call: a connection that never runs a command does not touch the process signals.
  let runEnv: ReturnType<typeof runToolEnv> | null = null;
  const runs = () => (runEnv ??= runToolEnv(mcpRunManager()));
  tool(
    'run_command',
    {
      description:
        'Run one of the repo commands (test, lint, typecheck, build, dev, or a custom one from .acc/run.json) in this session folder. The person approves it on a card first. Waits for the result and returns the exit code and the end of the output; a dev server answers at once with its run id. Pass an unknown id to get the list of ids.',
      inputSchema: { id: z.string(), wait: z.boolean().optional() },
    },
    async (args) => text(await runCommandTool(args, runs()))
  );
  tool(
    'read_run_output',
    {
      description:
        'The last lines of a run that run_command started in this session, with its status and exit code. tail is the number of lines (default 100).',
      inputSchema: { runId: z.string(), tail: z.number().int().optional() },
    },
    async (args) => text(await readRunOutputTool(args, runs()))
  );
  // The child-session tools read acc.db on every call and hold nothing else, so they need no setup on connect.
  let childEnv: ReturnType<typeof childToolEnv> | null = null;
  const children = () => (childEnv ??= childToolEnv(root));
  tool(
    'start_session',
    {
      description:
        'Hand a sub-task to another agent as a child session and get its id back at once. The person approves each start on a card. The child gets your prompt and works on its own; read its answer with get_session_result. workspace is "shared" (this folder; children that may change files take turns) or "worktree" (its own git worktree, which you may suggest merging when it is done). readonly: true lets the child read and search only. Pass role (see list_team_roles) when team mode is on. Limits: a child may start children down to depth 2, at most 3 live children per session, and a cap on all agents together.',
      inputSchema: {
        agent: z.string(),
        prompt: z.string(),
        workspace: z.enum(['shared', 'worktree']).optional(),
        readonly: z.boolean().optional(),
        role: z.string().optional(),
      },
    },
    async (args) => text(await startSessionTool(args, children()))
  );
  tool(
    'list_team_roles',
    {
      description:
        'Roles you may start as child sessions, with position, model and whether they are read-only. Optional agent picks which CLI the model tier is resolved for.',
      inputSchema: { agent: z.string().optional() },
    },
    async (args) => text(await listTeamRolesTool(args, children()))
  );
  tool(
    'send_to_session',
    {
      description:
        'Send a follow-up message to a live child session you started. It waits for the child to be free, so read its result first when it is still working.',
      inputSchema: { id: z.string(), text: z.string() },
    },
    async (args) => text(await sendToSessionTool(args, children()))
  );
  tool(
    'get_session_result',
    {
      description:
        'The result of a child session you started: its status, its last message and a summary of the files it changed (at most 4 KB), and a merge suggestion for a worktree child that is done. wait_seconds (0 to 600) waits for the child to finish its turn.',
      inputSchema: { id: z.string(), wait_seconds: z.number().optional() },
    },
    async (args) => text(await getSessionResultTool(args, children()))
  );
  tool(
    'list_child_sessions',
    { description: 'The child sessions you started: id, agent, status, whether it works in a worktree and whether it is read-only.', inputSchema: {} },
    async () => text(await listChildSessionsTool(children()))
  );
  tool('get_constitution', { description: 'Spec Kit constitution template.', inputSchema: {} }, async () => text(getConstitution(root)));
  // Resources and prompts are listed once, at start. Without a pinned workspace only content that is not tied to a repo is listed.
  const listed: Scope = fixed ? scope : { global: true };
  const registry = scopedRegistry(root, listed);
  for (const rule of registry.rules) {
    const uri = `acc://rules/${rule.id}`;
    server.registerResource(rule.id, uri, { description: rule.title, mimeType: 'text/markdown' }, async (resourceUri) => {
      const body = readResource(root, uri, listed);
      return { contents: [{ uri: resourceUri.href, mimeType: 'text/markdown', text: 'text' in body ? body.text : body.error }] };
    });
  }
  for (const skill of registry.skills) {
    const uri = `acc://skills/${skill.name}`;
    server.registerResource(skill.name, uri, { description: skill.description, mimeType: 'text/markdown' }, async (resourceUri) => {
      const body = readResource(root, uri, listed);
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
  for (const prompt of listPrompts(root, listed).prompts) {
    if (prompt.id === 'correct') {
      // The prompt a person runs as a slash command. The note is what they typed after it.
      server.registerPrompt(prompt.id, { description: prompt.description || prompt.title, argsSchema: { note: z.string().optional() } }, async (args) => {
        correctPromptAt = Date.now();
        const body = getPrompt(root, 'correct', listed);
        const note = typeof args.note === 'string' ? args.note.trim() : '';
        const instructions = 'body' in body && typeof body.body === 'string' ? body.body : '';
        return { messages: [{ role: 'user', content: { type: 'text', text: note ? `${instructions}\n\nThe person says: ${note}` : instructions } }] };
      });
      continue;
    }
    server.registerPrompt(prompt.id, { description: prompt.description || prompt.title }, async () => ({
      messages: [{ role: 'user', content: { type: 'text', text: JSON.stringify(getPrompt(root, prompt.id, listed)) } }],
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
