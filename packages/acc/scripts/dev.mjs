import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { setInterval } from 'node:timers';
import { pathToFileURL } from 'node:url';

const bin = path.resolve(import.meta.dirname, '../bin/acc.js');
const build = spawnSync(process.execPath, [path.resolve(import.meta.dirname, 'build.mjs')], { stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);
const status = spawnSync(process.execPath, [bin, 'server', 'status'], { stdio: 'inherit' });
if (status.status === 0) {
  process.stdout.write('Using the existing ACC server.\n');
  setInterval(() => {}, 60_000);
} else {
  process.argv = [process.execPath, bin, 'server', 'run', '--idle-exit', '0'];
  await import(pathToFileURL(bin).href);
}
