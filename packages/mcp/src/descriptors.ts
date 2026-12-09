import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from './server.js';

export interface ToolDescriptor {
  name: string;
  description: string;
  inputSchema: unknown;
}

const cache = new Map<string, ToolDescriptor[]>();

/**
 * The tools of the ACC MCP server exactly as a client lists them: name, description and input schema. This is what an
 * agent loads into its context for the server, so the context budget measures it. The server runs in this process over
 * an in-memory pipe; no tool is called and nothing is read from a repo or written to the database.
 */
export async function accToolDescriptors(root: string): Promise<ToolDescriptor[]> {
  const cached = cache.get(root);
  if (cached) return cached;
  const server = createServer(root, root, { global: true });
  const client = new Client({ name: 'acc-budget', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const listed = await client.listTools();
    const tools = listed.tools.map((tool) => ({ name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema }));
    cache.set(root, tools);
    return tools;
  } finally {
    await client.close();
    await server.close();
  }
}
