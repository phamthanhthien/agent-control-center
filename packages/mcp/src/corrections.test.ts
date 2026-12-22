import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, listCorrections, openDatabase, type AccDatabase } from '@acc/db';
import { matchRules, recordCorrectionTool } from './corrections.js';
import { createServer } from './server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const FAKE_TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;

let accHome: string;
let previousHome: string | undefined;
let client: Client | undefined;

beforeEach(() => {
  previousHome = process.env.ACC_HOME;
  accHome = mkdtempSync(path.join(tmpdir(), 'acc-mcp-corrections-'));
  process.env.ACC_HOME = accHome;
});

afterEach(async () => {
  await client?.close();
  client = undefined;
  if (previousHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previousHome;
  rmSync(accHome, { recursive: true, force: true });
});

/** A database that knows workspace `app` and a running Kiro session in it. */
function seed(): void {
  const db = openDatabase(path.join(accHome, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(path.join(accHome, 'repo'));
  const stamp = new Date().toISOString();
  db.$sqlite
    .prepare(
      "INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, turns) VALUES ('01SESSIONKIRO', 'kiro', 'native-kiro', 0, 'cli', 'app', 'm1', 'me', ?, ?, 'running', 4)"
    )
    .run(stamp, stamp);
  closeDatabase(db);
}

async function connect(scope: Parameters<typeof createServer>[2]): Promise<Client> {
  const server = createServer(root, root, scope);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'kiro-cli', version: '2.27.1' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

async function record(args: Record<string, unknown>) {
  const result = (await client!.callTool({ name: 'record_correction', arguments: args })) as { content: { text: string }[] };
  return JSON.parse(result.content[0]!.text) as {
    recorded: boolean;
    id?: string;
    ruleId?: string;
    reason?: string;
    matchedRules?: { id: string; title: string; score: number }[];
  };
}

function stored(): ReturnType<typeof listCorrections> {
  const db: AccDatabase = openDatabase(path.join(accHome, 'acc.db'));
  try {
    return listCorrections(db);
  } finally {
    closeDatabase(db);
  }
}

describe('record_correction', () => {
  it('is listed with the input schema of the design and all four hints', async () => {
    await connect({ workspaceId: 'app' });
    const tool = (await client!.listTools()).tools.find((item) => item.name === 'record_correction');
    expect(tool).toBeDefined();
    expect(Object.keys((tool!.inputSchema as { properties: object }).properties)).toEqual(['wrong', 'right', 'ruleId', 'paths']);
    expect(tool!.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
  });

  it('stores the correction with the session of the client, finds the rule and returns the top matches', async () => {
    seed();
    await connect({ workspaceId: 'app' });
    const answer = await record({
      wrong: 'I wrote the file with CRLF line endings',
      right: 'Always write LF line endings and hash them after converting CRLF to LF',
      paths: ['src/a.ts'],
    });
    expect(answer.recorded).toBe(true);
    expect(answer.ruleId).toBe('line-endings');
    expect(answer.matchedRules!.length).toBeGreaterThan(0);
    expect(answer.matchedRules!.length).toBeLessThanOrEqual(3);
    expect(answer.matchedRules![0]).toMatchObject({ id: 'line-endings', title: expect.any(String) });
    expect(answer.matchedRules![0]!.score).toBeGreaterThanOrEqual(0.5);
    const scores = answer.matchedRules!.map((item) => item.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    const [row] = stored();
    expect(row).toMatchObject({
      id: answer.id,
      workspaceId: 'app',
      sessionId: '01SESSIONKIRO',
      ruleId: 'line-endings',
      method: 'tool',
      paths: ['src/a.ts'],
    });
  });

  it('uses a rule id the agent gives, and falls back to matching when the id is unknown', async () => {
    seed();
    await connect({ workspaceId: 'app' });
    const given = await record({ wrong: 'a thing', right: 'another thing', ruleId: 'line-endings' });
    expect(given).toMatchObject({ recorded: true, ruleId: 'line-endings' });
    const unknown = await record({ wrong: 'wrote CRLF line endings', right: 'write LF line endings', ruleId: 'no-such-rule' });
    expect(unknown.ruleId).toBe('line-endings');
    expect(stored().map((item) => item.ruleId)).toEqual(['line-endings', 'line-endings']);
  });

  it('keeps no rule when nothing matches well enough', async () => {
    seed();
    await connect({ workspaceId: 'app' });
    const answer = await record({ wrong: 'zzqx plugh', right: 'xyzzy frobnicate' });
    expect(answer).toMatchObject({ recorded: true, matchedRules: [] });
    expect(answer.ruleId).toBeUndefined();
    expect(stored()[0]!.ruleId).toBeNull();
  });

  it('removes secrets and private blocks before storing', async () => {
    seed();
    await connect({ workspaceId: 'app' });
    await record({ wrong: `printed ${FAKE_TOKEN} <private>my password is hunter2hunter2</private>`, right: 'never print tokens' });
    const text = JSON.stringify(stored());
    expect(text).not.toContain(FAKE_TOKEN);
    expect(text).not.toContain('hunter2');
    expect(text).toContain('never print tokens');
  });

  it('answers with a reason, and stores nothing, for an empty side, a missing database or a repo that is switched off', async () => {
    await connect({ workspaceId: 'app' });
    expect(await record({ wrong: 'a', right: 'b' })).toMatchObject({ recorded: false, reason: expect.stringContaining('acc init') });
    seed();
    expect(await record({ wrong: '', right: 'b' })).toMatchObject({ recorded: false, reason: expect.stringContaining('wrong') });
    expect(await record({ wrong: 'a', right: '<private>x</private>' })).toMatchObject({ recorded: false });
    await client!.close();
    await connect({ workspaceId: 'app', off: true });
    expect(await record({ wrong: 'a', right: 'b' })).toMatchObject({ recorded: false, reason: expect.stringContaining('off') });
    expect(stored()).toEqual([]);
  });

  it('records without a repo as a correction with no workspace', async () => {
    seed();
    const answer = await recordCorrectionTool(root, { global: true }, { wrong: 'a', right: 'b' }, 'kiro-cli');
    expect(answer).toMatchObject({ recorded: true });
    expect(stored()[0]).toMatchObject({ workspaceId: null, sessionId: null });
  });
});

describe('the correct prompt', () => {
  it('is listed as an MCP prompt and tells the agent to call record_correction', async () => {
    await connect({ global: true });
    const prompts = (await client!.listPrompts()).prompts;
    expect(prompts.map((prompt) => prompt.name)).toContain('correct');
    const got = await client!.getPrompt({ name: 'correct', arguments: { note: 'you used npm' } });
    const message = got.messages[0]!.content as { type: string; text: string };
    expect(message.text).toContain('record_correction');
    expect(message.text).toContain('you used npm');
    expect((await client!.getPrompt({ name: 'correct' })).messages[0]!.content).not.toMatchObject({ text: expect.stringContaining('you used npm') });
  });

  it('marks the next record_correction as stored by the prompt, once', async () => {
    seed();
    await connect({ workspaceId: 'app' });
    await record({ wrong: 'before the prompt', right: 'fine' });
    await client!.getPrompt({ name: 'correct' });
    await record({ wrong: 'after the prompt', right: 'fine' });
    await record({ wrong: 'a second call', right: 'fine' });
    expect(Object.fromEntries(stored().map((item) => [item.wrong, item.method]))).toEqual({
      'before the prompt': 'tool',
      'after the prompt': 'prompt',
      'a second call': 'tool',
    });
  });
});

describe('matchRules', () => {
  it('ranks rules by the share of the correction words they contain and ignores filler', () => {
    const matches = matchRules(root, { global: true }, 'wrote CRLF line endings instead of LF');
    expect(matches[0]).toMatchObject({ id: 'line-endings' });
    expect(matches.every((match) => match.score > 0 && match.score <= 1)).toBe(true);
    expect(matchRules(root, { global: true }, 'the and for')).toEqual([]);
    expect(matchRules(root, { off: true }, 'CRLF line endings')).toEqual([]);
  });
});
