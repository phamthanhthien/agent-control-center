/* global process, console */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeGatewayPolicy } from '@acc/core';
import { createContainer } from '@acc/server/container';
import { runServer } from '@acc/server/lifecycle';
import { stopServer, waitForServer } from '@acc/server/control';
import { isDbOp, runDbOp, createGateway, createGatewayService, findContent, gatewayServerDefs } from '../dist/index.js';

const home = mkdtempSync(path.join(tmpdir(), 'acc-bench-'));
Object.assign(process.env, { HOME: home, USERPROFILE: home, ACC_HOME: home, ACC_MCP_MODE: 'server', ACC_SECRET_BACKEND: 'file' });
function put(file, text) {
  const target = path.join(home, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
}
async function bench(name, target, run) {
  await run(0);
  const samples = [];
  let misses = 0;
  for (let i = 0; i < 200; i++) {
    const start = performance.now();
    const ok = await run(i);
    samples.push(performance.now() - start);
    if (!ok) misses++;
  }
  samples.sort((a, b) => a - b);
  console.log(name, 'p50', samples[99].toFixed(2), 'p95', samples[189].toFixed(2), 'ms, misses', misses, '/ 200');
  if (misses || (process.argv.includes('--enforce') && samples[189] >= target)) process.exitCode = 1;
}
let stopped, client;
try {
  writeGatewayPolicy(home, { servers: { fixture: { trustAnnotations: true } } });
  put('acc.config.yaml', 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n');
  for (let i = 0; i < 300; i++)
    put('registry/skills/task-' + i + '/SKILL.md', '---\nname: task-' + i + '\ndescription: Handle request' + i + '\n---\nFollow the task instructions.\n');
  put(
    'library/mcp/servers.yaml',
    JSON.stringify({
      servers: {
        fixture: {
          command: process.execPath,
          args: [path.resolve(import.meta.dirname, '../src/fixtures/gateway-server.mjs')],
          gateway: true,
        },
      },
    })
  );
  const appVersion = 'bench';
  stopped = runServer(createContainer({ home, schemaVersion: 'bench', appVersion }), {
    home,
    appVersion,
    mcp: { gateway: createGatewayService(home), dbOp: async (op, args) => (isDbOp(op) ? { result: runDbOp(op, args, home) ?? null } : null) },
  });
  await waitForServer(home);
  client = createGateway();
  const defs = await gatewayServerDefs(home, 'bench');
  await bench('find_skill', 150, (i) => findContent(home, 'skill', { query: 'request' + (100 + i) }).hits.some((hit) => hit.id === 'task-' + (100 + i)));
  await bench('find_mcp', 150, () => client.findMcp(defs, { query: 'echo' }, 'bench').then((r) => r.hits.some((hit) => hit.tool === 'echo_text')));
  // Include the echo itself, a conservative upper bound on gateway overhead.
  // Allow for filesystem and loopback jitter on shared Windows runners.
  const callTarget = process.platform === 'win32' ? 100 : 50;
  await bench(
    'call_tool',
    callTarget,
    async () => (await client.callTool(defs, 'fixture', 'echo_text', { text: 'ok' }, 'bench')).content?.[0]?.text === 'echo:ok'
  );
  if (client.pool.stats().live.length) throw new Error('Unexpected local fallback');
  console.log('Fixture native descriptor tokens:', client.catalog.servers()[0]?.descriptorTokens);
} finally {
  try {
    await client?.close();
    if (stopped) {
      await stopServer(home);
      await stopped;
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
