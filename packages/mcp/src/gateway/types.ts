import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';

/** One MCP server the gateway can start: a registry tool today, a library server in a later phase. */
export interface GatewayServerDef {
  workspace?: string;
  /** Registry tool id or library server id. */
  id: string;
  source: 'tool' | 'library';
  /** HTTP server (streamable HTTP). Wins over `command`. */
  url?: string | undefined;
  /** Stdio server: the executable, resolved on this machine by the caller. */
  command?: string | undefined;
  args: string[];
  /** Extra environment of the child. The SDK adds its own safe base environment. A value may hold a ${secret:<name>} reference. */
  env: Record<string, string>;
  /** HTTP headers of a URL server. A value may hold a ${secret:<name>} reference. */
  headers?: Record<string, string> | undefined;
}

/** One tool as a downstream server lists it. */
export interface DownstreamTool {
  name: string;
  title?: string | undefined;
  description?: string | undefined;
  inputSchema: unknown;
  annotations?: Record<string, unknown> | undefined;
}

export interface DownstreamResult {
  isError: boolean;
  content: unknown;
}

/** A connected downstream server. The real one wraps the SDK `Client`; tests give a fake. */
export interface Downstream {
  listTools(timeoutMs: number): Promise<{ tools: DownstreamTool[]; version?: string | undefined }>;
  callTool(name: string, args: Record<string, unknown>, timeoutMs: number): Promise<DownstreamResult>;
  close(): Promise<void>;
  /** Process id of a stdio server, for the synchronous kill at process exit. */
  pid(): number | null;
}

export interface ConnectHooks {
  /** Signs a URL server in with OAuth, from tokens in the secret store. Absent when the server has none. */
  authProvider?: OAuthClientProvider | undefined;
  /** The connection ended (crash, or closed from either side). */
  onClosed(): void;
  /** The server sent `notifications/tools/list_changed`. */
  onToolsChanged(): void;
}

export type Connector = (def: GatewayServerDef, hooks: ConnectHooks) => Promise<Downstream>;

export type FindKind = 'skill' | 'mcp' | 'agent' | 'rule';

export interface FindHit {
  id: string;
  kind: FindKind;
  title: string;
  /** At most 200 characters. */
  description: string;
  snippet: string;
  delivery: 'native' | 'gateway';
  source: string;
}

export type McpAccess = 'read' | 'write' | 'destructive';

export interface McpHit extends FindHit {
  kind: 'mcp';
  server: string;
  tool: string;
  inputSchema: unknown;
  /** From the downstream annotations (§8.1). */
  access: McpAccess;
  /** What `call_tool` does for this tool right now. */
  approval: 'allow' | 'ask' | 'deny';
}

export interface FindResult<Hit = FindHit> {
  hits: Hit[];
  hint?: string;
  errors?: { source: string; error: string }[];
}
