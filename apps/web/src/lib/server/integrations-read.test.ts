import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readMcpDataCore, readSpeckitDataCore, readSpeckitExtensionsCore, readTargetsDataCore } from '@acc/cli';
import { closeDatabase, openDatabase } from '@acc/db';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { createReadServices } from '@acc/server/reads';
import { readMcpData, readSpeckitData, readSpeckitExtensions, readTargetsData } from './integrations';

const saved = { home: process.env.ACC_HOME, root: process.env.ACC_ROOT, mode: process.env.ACC_READ_MODE };
const BASE = 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local }\n';
let home: string;
let root: string;
let repo: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-integrations-root-')));
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-integrations-home-')));
  repo = path.join(home, 'repo');
  mkdirSync(path.join(root, 'registry', 'mcp'), { recursive: true });
  mkdirSync(path.join(root, 'registry', 'hooks'), { recursive: true });
  mkdirSync(path.join(root, 'registry', 'speckit', 'extensions', 'security-review'), { recursive: true });
  writeFileSync(
    path.join(root, 'acc.config.yaml'),
    `${BASE}targets:\n  - { id: kiro, use: builtin:kiro, enabled: true }\n  - { id: cursor, use: builtin:cursor, enabled: true }\n`
  );
  writeFileSync(path.join(root, 'registry', 'mcp', 'servers.yaml'), 'servers:\n  codegraph:\n    command: codegraph\n');
  writeFileSync(path.join(root, 'registry', 'hooks', 'acc-session.json'), JSON.stringify({ event: 'sessionStart', command: 'acc hook session-start' }));
  writeFileSync(path.join(root, 'registry', 'speckit', 'extensions', 'security-review', 'extension.md'), '# Security review\n');
  symlinkSync(path.join(process.cwd(), 'packages'), path.join(root, 'packages'), 'junction');
  mkdirSync(path.join(repo, 'specs', '001-export'), { recursive: true });
  writeFileSync(path.join(repo, 'specs', '001-export', 'spec.md'), '# Export\n');
  writeFileSync(path.join(repo, 'specs', '001-export', 'tasks.md'), '- [x] one\n- [ ] two\n');
  process.env.ACC_HOME = home;
  process.env.ACC_ROOT = root;
  delete process.env.ACC_READ_MODE;
  const db = openDatabase(path.join(home, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  closeDatabase(db);
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
  for (const [key, value] of [
    ['ACC_HOME', saved.home],
    ['ACC_ROOT', saved.root],
    ['ACC_READ_MODE', saved.mode],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function readAll() {
  return { targets: await readTargetsData(), mcp: await readMcpData(), speckit: await readSpeckitData(), extensions: await readSpeckitExtensions() };
}

describe('integration and Spec Kit reads', () => {
  it('come from a running server the same as from this process (parity)', { timeout: 60_000 }, async () => {
    const direct = await readAll();
    expect(direct.targets.matrix.rows.map((row) => row.id)).toEqual(['app']);
    expect(direct.mcp.servers.map((server) => server.id)).toEqual(['codegraph']);
    expect(direct.mcp.hooks.map((hook) => hook.canonical)).toEqual(['session.start']);
    expect(direct.speckit.specs.map((spec) => [spec.workspace, spec.name, spec.done, spec.total])).toEqual([['app', '001-export', 1, 2]]);
    expect(direct.extensions).toEqual([{ id: 'security-review', title: 'Security review', files: ['extension.md'] }]);
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const reads = createReadServices({
      home,
      root,
      doctor: () => [],
      acp: () => false,
      integrations: {
        targets: (dash) => readTargetsDataCore({ root, home, dash }),
        mcp: (dash) => readMcpDataCore({ root, home, dash }),
        speckit: (dash) => readSpeckitDataCore({ root, home, dash }),
        extensions: () => readSpeckitExtensionsCore(root),
      },
    });
    const stopped = runServer(container, { home, appVersion: 'test', reads });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect(await readAll()).toEqual(direct);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('fall back to the direct read in server mode when no server runs', async () => {
    process.env.ACC_READ_MODE = 'server';
    expect((await readSpeckitExtensions()).map((item) => item.id)).toEqual(['security-review']);
    expect((await readMcpData()).servers.map((server) => server.id)).toEqual(['codegraph']);
  });
});
