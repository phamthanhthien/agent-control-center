// Installs a packed @ptthien/acc into a temp prefix and runs the CLI from there.
// Everything lives under one temp folder: the npm prefix, ACC_HOME, HOME and a fake git repo. Nothing touches the real home.
// Usage: node scripts/pack-install-check.mjs [--tarball <file> | --tarball-dir <dir with one .tgz>] [--space] [--dashboard [--port 3999]] [--keep]
//   --space      put the temp folder under a directory whose name contains a space
//   --dashboard  also start `acc dashboard` on 127.0.0.1 and request the pages (needs a tarball built with the dashboard)
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';

const { fetch } = globalThis;

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const win = process.platform === 'win32';
const pkgDir = path.join(import.meta.dirname, '..');

const base = mkdtempSync(path.join(tmpdir(), flag('--space') ? 'acc pack check ' : 'acc-pack-check-'));
const work = flag('--space') ? path.join(base, 'with space') : base;
mkdirSync(work, { recursive: true });
const prefix = path.join(work, 'prefix');
const binDir = win ? prefix : path.join(prefix, 'bin');
const home = path.join(work, 'home');
const accHome = path.join(work, 'acc-home');
const repo = path.join(work, 'fake-repo');
for (const dir of [home, accHome, repo]) mkdirSync(dir, { recursive: true });

const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  ACC_HOME: accHome,
  PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
  NO_COLOR: '1',
  NPM_CONFIG_UPDATE_NOTIFIER: 'false',
};
delete env.ACC_ROOT;
delete env.ACC_REGISTRY;

const results = [];
let failed = false;
function record(name, ok, detail) {
  results.push({ name, ok });
  if (!ok) failed = true;
  process.stdout.write(
    `${ok ? 'PASS' : 'FAIL'} ${name}${
      detail
        ? `\n${detail
            .trim()
            .split('\n')
            .map((line) => `     ${line}`)
            .join('\n')}`
        : ''
    }\n`
  );
}

// On Windows the commands run through cmd.exe (shell: true), which joins args with spaces unquoted.
// Quote any arg with whitespace or quotes so paths like "custom registry" stay one argument.
const shellArgs = (args) => (win ? args.map((arg) => (/[\s"]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg)) : args);

function run(command, args, options = {}) {
  const out = spawnSync(command, shellArgs(args), {
    cwd: options.cwd ?? work,
    env: options.env ?? env,
    encoding: 'utf8',
    shell: win,
    timeout: options.timeout ?? 180_000,
  });
  return { status: out.status, stdout: out.stdout ?? '', stderr: out.stderr ?? '' };
}

/** Last JSON value in `text` (array or object). Ignores leading prepack / npm log lines on stdout. */
function extractJson(text) {
  const trimmed = text.trim();
  const starts = [];
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '[' || ch === '{') starts.push(i);
  }
  for (let s = starts.length - 1; s >= 0; s -= 1) {
    const slice = trimmed.slice(starts[s]);
    try {
      JSON.parse(slice);
      return slice;
    } catch {
      // Try an earlier start.
    }
  }
  return trimmed;
}

function step(name, command, args, expectation = {}) {
  const out = run(command, args, expectation);
  const text = `${out.stdout}${out.stderr}`;
  const okStatus = expectation.status === undefined ? out.status === 0 : out.status === expectation.status;
  const okText = (expectation.includes ?? []).every((needle) => text.includes(needle));
  const okAbsent = (expectation.excludes ?? []).every((needle) => !text.includes(needle));
  record(name, okStatus && okText && okAbsent, `exit ${out.status}\n${text.slice(0, 1500)}`);
  return out;
}

// 1. Tarball: the one given, or a fresh `npm pack` (the prepack script builds the dashboard unless --ignore-scripts is passed).
let tarball = option('--tarball');
const tarballDir = option('--tarball-dir');
if (!tarball && tarballDir) {
  const found = readdirSync(tarballDir).filter((name) => name.endsWith('.tgz'));
  if (found.length !== 1) {
    process.stderr.write(`expected one .tgz in ${tarballDir}, found ${found.length}\n`);
    process.exit(1);
  }
  tarball = path.join(tarballDir, found[0]);
}
if (!tarball) {
  const packed = run('npm', ['pack', '--pack-destination', work, '--json'], { cwd: pkgDir });
  if (packed.status !== 0) {
    process.stderr.write(packed.stderr || packed.stdout);
    process.exit(1);
  }
  // prepack may still print progress on stdout; take the last JSON array/object in the stream.
  const jsonText = extractJson(packed.stdout);
  let rows;
  try {
    rows = JSON.parse(jsonText);
  } catch {
    process.stderr.write(`npm pack --json did not return JSON:\n${packed.stdout.slice(0, 2000)}\n`);
    process.exit(1);
  }
  const row = Array.isArray(rows) ? rows[0] : rows;
  tarball = path.join(work, String(row.filename).replace(/^.*\//, ''));
}
tarball = path.resolve(tarball);
process.stdout.write(`tarball ${tarball} (${statSync(tarball).size} bytes)\nwork dir ${work}\n`);

// 2. Global-style install into a temp prefix, so the real global prefix is never used.
const install = run('npm', ['install', '--global', '--prefix', prefix, '--no-audit', '--no-fund', tarball], { timeout: 600_000 });
record('npm install --global --prefix <tmp>', install.status === 0, `exit ${install.status}\n${install.stderr.slice(-1500)}`);
if (install.status !== 0) process.exit(1);

const acc = (...args) => ['acc', args];
const installed = path.join(win ? path.join(prefix, 'node_modules') : path.join(prefix, 'lib', 'node_modules'), '@ptthien', 'acc');
record(
  'installed package has pack/ and dist/',
  existsSync(path.join(installed, 'pack', 'acc.config.yaml')) && existsSync(path.join(installed, 'dist', 'bin.js'))
);

const docsFiles = ['vi', 'en'].map((locale) => {
  const folder = path.join(installed, 'docs', 'features', locale);
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.md')).length : 0;
});
record(
  'installed package has the docs markdown (vi and en)',
  docsFiles.every((count) => count > 0),
  `vi ${docsFiles[0]}, en ${docsFiles[1]}`
);

// 3. CLI from the install.
step('acc --help', ...acc('--help'), { includes: ['acc init', 'acc dashboard'] });
// CI has no AI tool installed, so init would skip them all. Name the tools to set up.
step('acc init', ...acc('init', '--target', 'cursor,kiro'));
const machine = readFileSync(path.join(accHome, 'machine.yaml'), 'utf8');
record('machine.yaml accPath is the packaged pack/', machine.includes('pack') && !machine.includes('agent-control-center'), machine);

// 4. A fake git repo (never a real workspace).
run('git', ['init', '-q'], { cwd: repo });
writeFileSync(path.join(repo, 'README.md'), '# fake\n');
step('acc sync <fake repo>', ...acc('sync', repo));
record('sync wrote .cursor/mcp.json', existsSync(path.join(repo, '.cursor', 'mcp.json')));
step('acc hooks install <fake repo>', ...acc('hooks', 'install', path.basename(repo)));
step('acc hooks status', ...acc('hooks', 'status'));
const doctor = step('acc doctor', ...acc('doctor'), {
  excludes: ['fail ', 'warn root'],
  includes: ['the registry packaged with this install'],
});
record('doctor: hook script matches this CLI', doctor.stdout.includes('ok hook script matches this CLI'), doctor.stdout);
step('acc sessions', ...acc('sessions'));
step('acc memory doctor', ...acc('memory', 'doctor'));

// 4b. The local server from the install: start it detached, ask /api/v1/health with the token from server.json, stop it.
// It uses the temp ACC_HOME, so it never touches a real server.
const serverStart = step('acc server start', ...acc('server', 'start', '--idle-exit', '2'), { includes: ['ACC server started'] });
if (serverStart.status === 0) {
  try {
    const info = JSON.parse(readFileSync(path.join(accHome, 'server.json'), 'utf8'));
    const res = await fetch(`http://127.0.0.1:${info.port}/api/v1/health`, { headers: { authorization: `Bearer ${info.token}` } });
    const health = await res.json().catch(() => ({}));
    record('server /api/v1/health answers ok with the token', res.status === 200 && health.status === 'ok', JSON.stringify(health));
    const anonymous = await fetch(`http://127.0.0.1:${info.port}/api/v1/health`);
    const docsRes = await fetch(`http://127.0.0.1:${info.port}/api/v1/docs`, { headers: { authorization: `Bearer ${info.token}` } });
    const docs = await docsRes.json().catch(() => ({}));
    record(
      'server /api/v1/docs returns the bundled docs',
      docsRes.status === 200 && Array.isArray(docs.files) && docs.files.length > 0,
      `status ${docsRes.status}, ${docs.files?.length ?? 0} files`
    );
    record('server /api/v1/health refuses a request without the token', anonymous.status === 401, `status ${anonymous.status}`);
  } catch (error) {
    record('server /api/v1/health answers ok with the token', false, String(error));
  }
  step('acc server status', ...acc('server', 'status'), { includes: ['running pid='] });
}
step('acc server stop', ...acc('server', 'stop'));
step('acc server status after stop', ...acc('server', 'status'), { status: 3, includes: ['not running'] });
// 5. --registry / ACC_REGISTRY point at another folder.
const custom = path.join(work, 'custom registry');
cpSync(path.join(installed, 'pack'), custom, { recursive: true });
step('acc --registry <dir> doctor', ...acc('--registry', custom, 'doctor'), { includes: [`root ${custom} (from ACC_REGISTRY)`] });
step('ACC_REGISTRY=<dir> acc doctor', 'acc', ['doctor'], { env: { ...env, ACC_REGISTRY: custom }, includes: [`root ${custom} (from ACC_REGISTRY)`] });
// A machine.yaml accPath left over from a clone: doctor names the source and warns (the resolve order is unchanged).
const machineFile = path.join(accHome, 'machine.yaml');
const machineText = readFileSync(machineFile, 'utf8');
writeFileSync(machineFile, machineText.replace(/^accPath:.*(?:\r?\n[ \t]+.*)*/m, `accPath: ${JSON.stringify(custom)}`));
step('doctor warns about a stale machine.yaml accPath', ...acc('doctor'), {
  includes: ['(from machine.yaml accPath), not the registry packaged with this install'],
});
writeFileSync(machineFile, machineText);

// 6. `acc mcp serve` answers an initialize request and exits when stdin closes.
await new Promise((resolve) => {
  const child = spawn('acc', ['mcp', 'serve'], { cwd: work, env, shell: win, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (err += chunk));
  const guard = setTimeout(() => {
    child.kill();
    record('acc mcp serve answers initialize and exits on stdin close', false, `timeout\n${out}\n${err}`);
    resolve();
  }, 60_000);
  child.on('exit', (code) => {
    clearTimeout(guard);
    record(
      'acc mcp serve answers initialize and exits on stdin close',
      out.includes('"protocolVersion"') && code === 0,
      `exit ${code}\n${out.slice(0, 400)}\n${err.slice(0, 400)}`
    );
    resolve();
  });
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'pack-check', version: '0' } } })}\n`
  );
  setTimeout(() => child.stdin.end(), 3000);
});

// 7. The dashboard, from the packaged copy.
if (flag('--dashboard')) {
  const port = Number(option('--port') ?? 3999);
  const child = spawn('acc', ['dashboard', '--no-open', '--port', String(port)], { cwd: work, env, shell: win, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (chunk) => (log += chunk));
  child.stderr.on('data', (chunk) => (log += chunk));
  const deadline = Date.now() + 90_000;
  let ready = false;
  while (Date.now() < deadline && !ready) {
    ready = await fetch(`http://127.0.0.1:${port}/`).then(
      (res) => res.status === 200,
      () => false
    );
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  record('acc dashboard answers on 127.0.0.1', ready, log);
  if (ready) {
    for (const route of ['/', '/memory', '/sessions', '/settings/health']) {
      const res = await fetch(`http://127.0.0.1:${port}${route}`);
      record(`dashboard ${route} is 200 (index.html fallback)`, res.status === 200 && (await res.text()).includes('<div id="root">'));
    }
    // The pages read through the same-origin /api proxy, which adds the server token; the server was started by acc dashboard.
    const api = await fetch(`http://127.0.0.1:${port}/api/v1/summary`);
    record('dashboard /api proxy reaches the local server', api.status === 200, `status ${api.status}`);
  }
  // Stop only the process this script started.
  if (win) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else child.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 1500));
}

if (!flag('--keep')) rmSync(base, { recursive: true, force: true });
process.stdout.write(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed\n`);
process.exit(failed ? 1 : 0);
