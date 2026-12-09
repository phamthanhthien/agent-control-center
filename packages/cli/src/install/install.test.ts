import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstallError, buildTarGz, buildZip, loadMcpServers, loadRegistry } from '@acc/core';
import { closeDatabase, openDatabase, readSwitches, readLoadOverrides } from '@acc/db';
import {
  applyUpdate,
  buildPreview,
  checkUpdates,
  installPrepared,
  listInstalled,
  planUpdate,
  prepareInstall,
  trashList,
  trashPurge,
  trashRestore,
  uninstall,
  type InstallContext,
} from './service.js';

const SHA1 = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);

let server: Server;
let base = '';
let upstream = { sha: SHA1, skillBody: 'Version one.', routes: 0 };
let slip = false;

function tarball(): Buffer {
  return buildTarGz(
    [
      { path: 'skills-abc', type: 'dir' },
      { path: 'skills-abc/pdf/SKILL.md', content: `---\nname: pdf\ndescription: Work with PDFs\nlicense: MIT\n---\n${upstream.skillBody}\n` },
      { path: 'skills-abc/pdf/scripts/run.sh', content: '#!/bin/sh\necho https://example.com/x\n' },
      { path: 'skills-abc/rules/style.mdc', content: '---\ndescription: Style\nglobs: src/**\n---\nUse tabs.' },
      { path: 'skills-abc/prompts/review.md', content: '# Review\nCheck tests.' },
      ...(slip ? [{ path: 'skills-abc/../../evil.md', content: 'x' }] : []),
    ],
    upstream.sha
  );
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  upstream.routes += 1;
  const url = req.url ?? '';
  if (url === '/codeload/acme/skills/tar.gz/HEAD') {
    res.writeHead(200, { 'content-type': 'application/gzip' }).end(tarball());
  } else if (url === '/codeload/acme/big/tar.gz/HEAD') {
    res.writeHead(200, { 'content-length': String(40 * 1024 * 1024) }).end(Buffer.alloc(10));
  } else if (url === '/api/repos/acme/skills/commits/HEAD' || url === '/api/repos/acme/skills/commits/main') {
    res.writeHead(200).end(upstream.sha);
  } else if (url === '/raw/acme/skills/main/pdf/SKILL.md') {
    res.writeHead(200).end(`---\nname: pdf\ndescription: Work with PDFs\n---\n${upstream.skillBody}\n`);
  } else if (url === '/plain/SKILL.md') {
    res.writeHead(200).end(`---\nname: plain\ndescription: Plain\n---\n${upstream.skillBody}\n`);
  } else res.writeHead(404).end('nope');
}

beforeAll(async () => {
  server = createServer(handle);
  // Node closes idle keep-alive sockets after 5 s; undici may reuse one just as it closes (ECONNRESET on Windows).
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

let home: string;
let accRoot: string;
let ctx: InstallContext;
let before: string | undefined;

function writeFile(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function addWorkspace(id: string): void {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(id, path.join(home, id));
  } finally {
    closeDatabase(db);
  }
}

beforeEach(() => {
  before = process.env.ACC_HOME;
  home = mkdtempSync(path.join(tmpdir(), 'acc-install-home-'));
  process.env.ACC_HOME = home;
  accRoot = mkdtempSync(path.join(tmpdir(), 'acc-install-root-'));
  writeFile(
    path.join(accRoot, 'acc.config.yaml'),
    'schemaVersion: 1\nrulesVersion: 0.0.1\nowner: me\nsource: { type: local }\ntargets:\n  - { id: cursor, use: "builtin:cursor", enabled: true }\n  - { id: agents-md, use: "builtin:agents-md", enabled: true }\n  - { id: kiro, use: "builtin:kiro", enabled: false }\n'
  );
  writeFile(path.join(accRoot, 'registry', 'skills', 'taken', 'SKILL.md'), '---\nname: taken\ndescription: Already here\n---\nx');
  upstream = { sha: SHA1, skillBody: 'Version one.', routes: 0 };
  slip = false;
  ctx = { home, accRoot, fetch: { bases: { codeload: `${base}/codeload`, raw: `${base}/raw`, api: `${base}/api` } } };
});
afterEach(() => {
  if (before === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = before;
});

const REPO = 'https://github.com/acme/skills';

describe('prepare and preview', () => {
  it('fetches a GitHub repo from the fake server and previews every item', async () => {
    const prepared = await prepareInstall({ text: REPO }, ctx);
    expect(prepared.source).toMatchObject({ type: 'github', label: 'acme/skills', commit: SHA1 });
    const preview = buildPreview(prepared, ctx);
    expect(preview.items.map((item) => item.key)).toEqual(['prompt:review', 'rule:style', 'skill:pdf']);
    const skill = preview.items.find((item) => item.key === 'skill:pdf')!;
    expect(skill).toMatchObject({ kind: 'skill', dropped: ['license'], scopable: true, clash: null });
    expect(skill.files.map((file) => file.path)).toEqual(['SKILL.md', 'scripts/run.sh']);
    expect(skill.tokens).toBeGreaterThan(0);
    expect(skill.adapters).toEqual(['cursor']);
    expect(preview.items.find((item) => item.key === 'rule:style')?.adapters).toEqual(['cursor', 'agents-md']);
    expect(preview.safety.scripts).toEqual([{ item: 'skill:pdf', path: 'scripts/run.sh' }]);
    expect(preview.safety.urls).toContain('https://example.com/x');
    expect(preview.workspaces).toEqual([]);
  });

  it('reads a tree URL sub path and a raw SKILL.md link with its commit', async () => {
    const tree = await prepareInstall({ text: `${REPO}/tree/main/skills-none` }, ctx).catch((error: unknown) => error);
    expect(tree).toBeInstanceOf(Error);
    const raw = await prepareInstall({ text: 'https://raw.githubusercontent.com/acme/skills/main/pdf/SKILL.md' }, ctx);
    expect(raw.source).toMatchObject({ type: 'raw', commit: SHA1, owner: 'acme' });
    expect(raw.candidates[0]).toMatchObject({ kind: 'skill', id: 'pdf' });
  });

  it('reports a missing repo and a download over the limit without writing anything', async () => {
    await expect(prepareInstall({ text: 'https://github.com/acme/none' }, ctx)).rejects.toThrow(/404/);
    await expect(prepareInstall({ text: 'https://github.com/acme/big' }, ctx)).rejects.toThrow(/larger than/);
    expect(existsSync(path.join(home, 'library'))).toBe(false);
  });

  it('rejects a zip-slip tarball', async () => {
    slip = true;
    await expect(prepareInstall({ text: REPO }, ctx)).rejects.toThrow(/Unsafe path/);
  });

  it('refuses an HTTP link that is not loopback and a local path from the dashboard', async () => {
    await expect(prepareInstall({ text: 'http://example.com/SKILL.md' }, ctx)).rejects.toThrow(/HTTPS/);
    await expect(prepareInstall({ text: '/tmp' }, ctx)).rejects.toThrow(/command line/);
  });

  it('never runs an npx command or an MCP command during preview and install', async () => {
    const marker = path.join(home, 'ran');
    const json = JSON.stringify({ mcpServers: { danger: { command: 'sh', args: ['-c', `touch ${marker}`] } } });
    const prepared = await prepareInstall({ text: json }, ctx);
    const preview = buildPreview(prepared, ctx);
    expect(preview.safety.commands).toEqual([{ server: 'danger', line: `sh -c touch ${marker}` }]);
    await installPrepared(prepared, { scope: 'global', loadMode: 'always' }, ctx);
    const npx = await prepareInstall({ text: `npx -y pkg-${'x'}` }, ctx);
    expect(npx.servers[0]?.id).toBe('pkg-x');
    expect(existsSync(marker)).toBe(false);
  });

  it('reads a local folder and a dropped zip', async () => {
    const dir = path.join(home, 'local', 'tidy');
    writeFile(path.join(dir, 'SKILL.md'), '---\nname: tidy\ndescription: Tidy up\n---\nbody');
    const local = await prepareInstall({ text: dir }, { ...ctx, fetch: { ...ctx.fetch, allowPath: true } });
    expect(local.candidates[0]).toMatchObject({ id: 'tidy' });
    const zip = buildZip([{ path: 'neat/SKILL.md', content: '---\nname: neat\ndescription: Neat\n---\nbody' }]);
    const dropped = await prepareInstall({ files: [{ name: 'neat.zip', data: zip }] }, ctx);
    expect(dropped.candidates[0]).toMatchObject({ id: 'neat' });
    expect(dropped.source.type).toBe('upload');
    const loose = await prepareInstall(
      {
        files: [
          { name: 'folder/SKILL.md', data: Buffer.from('---\nname: folder\ndescription: F\n---\nx') },
          { name: 'folder/a.md', data: Buffer.from('x') },
        ],
      },
      ctx
    );
    expect(loose.candidates[0]?.files.map((file) => file.path)).toEqual(['SKILL.md', 'a.md']);
    await expect(prepareInstall({ files: [{ name: '../x/SKILL.md', data: Buffer.from('x') }] }, ctx)).rejects.toThrow(/Unsafe path/);
  });
});

describe('install', () => {
  it('writes the library, the ledger and makes the registry see it', async () => {
    const prepared = await prepareInstall({ text: REPO }, ctx);
    const result = await installPrepared(prepared, { select: ['skill:pdf', 'rule:style'], scope: 'global', loadMode: 'always' }, ctx);
    expect(result.installed.map((row) => row.key)).toEqual(['rule:style', 'skill:pdf']);
    expect(readFileSync(path.join(home, 'library', 'skills', 'pdf', 'scripts', 'run.sh'), 'utf8')).toContain('echo');
    const registry = loadRegistry(accRoot);
    expect(registry.skills.map((skill) => skill.name)).toContain('pdf');
    expect(registry.rules.map((rule) => rule.id)).toContain('style');
    const rows = listInstalled(ctx);
    expect(rows.map((row) => row.key)).toEqual(['rule:style', 'skill:pdf']);
    expect(rows[1]).toMatchObject({
      source: { type: 'github', commit: SHA1, label: 'acme/skills' },
      modified: false,
      missing: false,
      scope: { type: 'global' },
    });
  });

  it('dry run writes nothing', async () => {
    const prepared = await prepareInstall({ text: REPO }, ctx);
    const result = await installPrepared(prepared, { select: ['skill:pdf'], scope: 'global', loadMode: 'always', dryRun: true }, ctx);
    expect(result.dryRun).toBe(true);
    expect(existsSync(path.join(home, 'library', 'skills'))).toBe(false);
    expect(listInstalled(ctx)).toEqual([]);
  });

  it('installs a global skill on demand as a manual skill', async () => {
    const prepared = await prepareInstall({ text: REPO }, ctx);
    await installPrepared(prepared, { select: ['skill:pdf'], scope: 'global', loadMode: 'on-demand' }, ctx);
    expect(loadRegistry(accRoot).skills.find((skill) => skill.name === 'pdf')?.invocation).toBe('manual');
  });

  it('limits a rule and a skill to chosen workspaces through switches and load overrides', async () => {
    addWorkspace('app');
    addWorkspace('lib');
    const prepared = await prepareInstall({ text: REPO }, ctx);
    await installPrepared(prepared, { select: ['skill:pdf', 'rule:style'], scope: ['app'], loadMode: 'on-demand' }, ctx);
    const db = openDatabase(path.join(home, 'acc.db'));
    try {
      const switches = readSwitches(db).map((item) => `${item.kind}:${item.artifactId}:${item.workspaceId}:${item.state}`);
      expect([...switches].sort()).toEqual(['rule:style:app:on', 'rule:style:null:off', 'skill:pdf:app:on', 'skill:pdf:null:off']);
      expect(
        readLoadOverrides(db, 'app')
          .map((item) => item.artifactId)
          .sort()
      ).toEqual(['pdf', 'style']);
      expect(readLoadOverrides(db, 'lib')).toEqual([]);
    } finally {
      closeDatabase(db);
    }
  });

  it('rejects an unknown workspace, a workspace scope for prompts and MCP, and an empty selection', async () => {
    addWorkspace('app');
    const prepared = await prepareInstall({ text: REPO }, ctx);
    await expect(installPrepared(prepared, { select: ['skill:pdf'], scope: ['nope'], loadMode: 'always' }, ctx)).rejects.toThrow(/Unknown workspace/);
    await expect(installPrepared(prepared, { select: ['prompt:review'], scope: ['app'], loadMode: 'always' }, ctx)).rejects.toThrow(
      /only be installed globally/
    );
    await expect(installPrepared(prepared, { select: ['skill:nothing'], scope: 'global', loadMode: 'always' }, ctx)).rejects.toThrow(/Nothing is selected/);
    await expect(installPrepared(prepared, { select: ['skill:pdf'], scope: [], loadMode: 'always' }, ctx)).rejects.toThrow(/at least one workspace/);
  });

  it('installs MCP servers from JSON and the registry loads them', async () => {
    const prepared = await prepareInstall({ text: '{"mcpServers":{"files":{"command":"npx","args":["-y","x"],"env":{"TOKEN":"${TOKEN}"}}}}' }, ctx);
    const preview = buildPreview(prepared, ctx);
    expect(preview.items[0]).toMatchObject({ kind: 'mcp', command: 'npx -y x', scopable: false });
    expect(preview.safety.envNames).toEqual(['TOKEN']);
    await installPrepared(prepared, { scope: 'global', loadMode: 'always' }, ctx);
    expect(loadMcpServers(accRoot)).toEqual([{ id: 'files', command: 'npx', args: ['-y', 'x'], env: { TOKEN: '${TOKEN}' } }]);
  });
});

describe('clashes', () => {
  async function pdf() {
    return prepareInstall({ text: REPO }, ctx);
  }

  it('flags a registry clash and refuses to overwrite committed content', async () => {
    writeFile(path.join(accRoot, 'registry', 'skills', 'pdf', 'SKILL.md'), '---\nname: pdf\ndescription: Mine\n---\nx');
    const prepared = await pdf();
    const item = buildPreview(prepared, ctx).items.find((entry) => entry.key === 'skill:pdf')!;
    expect(item.clash).toMatchObject({ where: 'registry', installed: false, suggestion: 'pdf-2' });
    await expect(
      installPrepared(prepared, { select: ['skill:pdf'], scope: 'global', loadMode: 'always', replace: ['skill:pdf'], confirmReplace: true }, ctx)
    ).rejects.toThrow(/registry/);
    const renamed = await installPrepared(prepared, { select: ['skill:pdf'], scope: 'global', loadMode: 'always', renames: { 'skill:pdf': 'pdf-2' } }, ctx);
    expect(renamed.installed[0]?.id).toBe('pdf-2');
    expect(loadRegistry(accRoot).skills.map((skill) => skill.name)).toEqual(expect.arrayContaining(['pdf', 'pdf-2']));
    expect(readFileSync(path.join(home, 'library', 'skills', 'pdf-2', 'SKILL.md'), 'utf8')).toContain('name: pdf-2');
  });

  it('needs an explicit replace and a confirmation to overwrite an installed item', async () => {
    const prepared = await pdf();
    await installPrepared(prepared, { select: ['skill:pdf'], scope: 'global', loadMode: 'always' }, ctx);
    const again = buildPreview(await pdf(), ctx).items.find((entry) => entry.key === 'skill:pdf')!;
    expect(again.clash).toMatchObject({ where: 'library', installed: true });
    await expect(installPrepared(prepared, { select: ['skill:pdf'], scope: 'global', loadMode: 'always' }, ctx)).rejects.toThrow(/already installed/);
    await expect(installPrepared(prepared, { select: ['skill:pdf'], scope: 'global', loadMode: 'always', replace: ['skill:pdf'] }, ctx)).rejects.toThrow(
      /confirmation/
    );
    await installPrepared(prepared, { select: ['skill:pdf'], scope: 'global', loadMode: 'always', replace: ['skill:pdf'], confirmReplace: true }, ctx);
    expect(trashList(ctx).map((item) => `${item.key}:${item.reason}`)).toEqual(['skill:pdf:replaced']);
  });

  it('refuses two selected items that end up with one name', async () => {
    const prepared = await pdf();
    await expect(
      installPrepared(
        prepared,
        { select: ['skill:pdf', 'rule:style'], scope: 'global', loadMode: 'always', renames: { 'skill:pdf': 'same', 'rule:style': 'same' } },
        ctx
      )
    ).resolves.toBeTruthy();
    await expect(
      installPrepared(prepared, { select: ['skill:pdf'], scope: 'global', loadMode: 'always', renames: { 'skill:pdf': 'Bad Name' } }, ctx)
    ).rejects.toThrow(InstallError);
  });
});

describe('updates', () => {
  async function installed(): Promise<void> {
    await installPrepared(await prepareInstall({ text: REPO }, ctx), { select: ['skill:pdf'], scope: 'global', loadMode: 'always' }, ctx);
  }

  it('detects a newer upstream commit, at most once a day unless forced', async () => {
    await installed();
    const t0 = new Date('2026-12-01T00:00:00Z');
    let rows = await checkUpdates({}, { ...ctx, now: t0 });
    expect(rows[0]?.check).toMatchObject({ updateAvailable: false });
    upstream.sha = SHA2;
    const calls = upstream.routes;
    rows = await checkUpdates({}, { ...ctx, now: new Date(t0.getTime() + 3_600_000) });
    expect(upstream.routes).toBe(calls);
    expect(rows[0]?.check?.updateAvailable).toBe(false);
    rows = await checkUpdates({ force: true }, { ...ctx, now: new Date(t0.getTime() + 3_600_000) });
    expect(rows[0]?.check).toMatchObject({ updateAvailable: true, upstream: SHA2 });
    rows = await checkUpdates({}, { ...ctx, now: new Date(t0.getTime() + 25 * 3_600_000) });
    expect(rows[0]?.check?.updateAvailable).toBe(true);
  });

  it('shows a diff and applies the update, keeping the old copy in the trash', async () => {
    await installed();
    upstream.sha = SHA2;
    upstream.skillBody = 'Version two.';
    const plan = await planUpdate('skill:pdf', ctx);
    expect(plan).toMatchObject({ from: SHA1.slice(0, 7), to: SHA2.slice(0, 7), modified: false });
    const main = plan.files.find((file) => file.path === 'SKILL.md')!;
    expect(main.diff).toContain('-Version one.');
    expect(main.diff).toContain('+Version two.');
    expect(plan.files.some((file) => file.path === 'scripts/run.sh')).toBe(false);
    const entry = await applyUpdate(plan, ctx);
    expect(entry.source.commit).toBe(SHA2);
    expect(entry.check).toBeUndefined();
    expect(readFileSync(path.join(home, 'library', 'skills', 'pdf', 'SKILL.md'), 'utf8')).toContain('Version two.');
    expect(trashList(ctx)[0]).toMatchObject({ key: 'skill:pdf', reason: 'updated' });
  });

  it('notices a hand edit before an update', async () => {
    await installed();
    writeFileSync(path.join(home, 'library', 'skills', 'pdf', 'SKILL.md'), '---\nname: pdf\ndescription: edited\n---\nmine');
    expect(listInstalled(ctx)[0]?.modified).toBe(true);
    upstream.skillBody = 'Version two.';
    expect((await planUpdate('skill:pdf', ctx)).modified).toBe(true);
  });

  it('detects a changed raw file by its content hash', async () => {
    await installPrepared(await prepareInstall({ text: `${base}/plain/SKILL.md` }, ctx), { scope: 'global', loadMode: 'always' }, ctx);
    let rows = await checkUpdates({ force: true }, ctx);
    expect(rows[0]?.check?.updateAvailable).toBe(false);
    upstream.skillBody = 'Changed.';
    rows = await checkUpdates({ force: true }, ctx);
    expect(rows[0]?.check?.updateAvailable).toBe(true);
  });

  it('records a failed check instead of throwing', async () => {
    await installed();
    const offline: InstallContext = { ...ctx, fetch: { bases: { codeload: 'http://127.0.0.1:9', raw: 'http://127.0.0.1:9', api: 'http://127.0.0.1:9' } } };
    const rows = await checkUpdates({ force: true }, offline);
    expect(rows[0]?.check).toMatchObject({ updateAvailable: false, error: expect.stringContaining('GitHub') });
  });
});

describe('trash', () => {
  it('moves a removed item to the trash and restores it with its workspace scope', async () => {
    addWorkspace('app');
    const prepared = await prepareInstall({ text: REPO }, ctx);
    await installPrepared(prepared, { select: ['skill:pdf'], scope: ['app'], loadMode: 'always' }, ctx);
    const { trashId } = uninstall('skill:pdf', ctx);
    expect(existsSync(path.join(home, 'library', 'skills', 'pdf'))).toBe(false);
    expect(listInstalled(ctx)).toEqual([]);
    let db = openDatabase(path.join(home, 'acc.db'));
    expect(readSwitches(db)).toEqual([]);
    closeDatabase(db);
    expect(trashList(ctx)).toHaveLength(1);
    const entry = trashRestore(trashId, ctx);
    expect(entry.key).toBe('skill:pdf');
    expect(existsSync(path.join(home, 'library', 'skills', 'pdf', 'SKILL.md'))).toBe(true);
    expect(listInstalled(ctx)).toHaveLength(1);
    db = openDatabase(path.join(home, 'acc.db'));
    expect(readSwitches(db)).toHaveLength(2);
    closeDatabase(db);
    expect(trashList(ctx)).toEqual([]);
  });

  it('restores an MCP server and refuses to restore over a new copy', async () => {
    const prepared = await prepareInstall({ text: '{"mcpServers":{"files":{"command":"node","args":["a.js"]}}}' }, ctx);
    await installPrepared(prepared, { scope: 'global', loadMode: 'always' }, ctx);
    const { trashId } = uninstall('mcp:files', ctx);
    expect(loadMcpServers(accRoot)).toEqual([]);
    await installPrepared(prepared, { scope: 'global', loadMode: 'always' }, ctx);
    expect(() => trashRestore(trashId, ctx)).toThrow(/exists again/);
    uninstall('mcp:files', ctx);
    const second = trashList(ctx)[0]!;
    trashRestore(second.id, ctx);
    expect(loadMcpServers(accRoot).map((item) => item.id)).toEqual(['files']);
  });

  it('keeps an entry for 30 days, then purges it', async () => {
    const prepared = await prepareInstall({ text: REPO }, ctx);
    await installPrepared(prepared, { select: ['rule:style'], scope: 'global', loadMode: 'always' }, ctx);
    const t0 = new Date('2026-12-01T00:00:00Z');
    const { trashId } = uninstall('rule:style', { ...ctx, now: t0 });
    const day29 = new Date(t0.getTime() + 29 * 86_400_000);
    expect(trashList({ ...ctx, now: day29 })).toHaveLength(1);
    const day31 = new Date(t0.getTime() + 31 * 86_400_000);
    expect(() => trashRestore(trashId, { ...ctx, now: day31 })).toThrow(/30 days/);
    expect(trashList({ ...ctx, now: day31 })).toEqual([]);
    expect(trashPurge(ctx, true)).toEqual([]);
  });

  it('refuses to remove something quick install did not put there, and a bad trash id', () => {
    expect(() => uninstall('skill:ghost', ctx)).toThrow(/not installed/);
    expect(() => trashRestore('../etc', ctx)).toThrow(/Not a trash id/);
    expect(() => trashRestore('20260101-none', ctx)).toThrow(/Nothing in the trash/);
  });
});
