import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase, listAcpPermissions, openDatabase } from '@acc/db';
import { initAcc, setAcpEnabled } from '../commands/engine.js';

/*
 * The y/a/n prompt of `acc run` needs a terminal. These tests run the real CLI inside a pseudo-terminal made by `script(1)` (BSD and
 * util-linux flavours), type the answers into it, and read what the CLI printed and wrote. `script` fails when its own stdin is a
 * socket (Node's pipes are), so a `cat |` in front gives it a real pipe.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, '../../../acp/src/testing/fake-agent.mjs');
const BIN = path.join(here, '../../bin/acc.js');
const canRun = process.platform !== 'win32' && spawnSync('script', ['-q', '/dev/null', 'true'], { stdio: 'ignore' }).status !== null && existsSync(BIN);

const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

interface Result {
  code: number | null;
  output: string;
  timedOut: boolean;
}

/** Runs `acc run kiro <prompt>` in a pty. `answer(output)` returns the keys to type once the output shows a prompt, or null to wait. */
function runInPty(
  env: NodeJS.ProcessEnv,
  cwd: string,
  prompt: string,
  answer: (output: string, answered: number) => string | null,
  ms = 15_000
): Promise<Result> {
  const argv = [process.execPath, BIN, 'run', 'kiro', prompt];
  const inner =
    process.platform === 'darwin' ? `script -q /dev/null ${argv.map(quote).join(' ')}` : `script -qec ${quote(argv.map(quote).join(' '))} /dev/null`;
  return new Promise((resolve) => {
    const child = spawn('sh', ['-c', `cat | ${inner}`], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    let answered = 0;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, ms);
    let closing = false;
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
      // `cat` only ends when its input does: close it once the CLI has said it is finished, so the pipeline can return.
      if (!closing && /^(done:|Stopping the session)/m.test(output)) {
        closing = true;
        setTimeout(() => child.stdin.end(), 500);
      }
      const keys = answer(output, answered);
      if (keys !== null) {
        answered += 1;
        setTimeout(() => child.stdin.write(keys), 100);
      }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output, timedOut });
    });
  });
}

const ASKED = /\[N\]o: /;
const answerOnce = (keys: string) => (output: string, answered: number) => (answered === 0 && ASKED.test(output) ? keys : null);

describe.skipIf(!canRun)('acc run prompt in a real terminal', { timeout: 40_000 }, () => {
  const saved = { home: process.env.ACC_HOME };
  let home = '';
  let repo = '';
  let env: NodeJS.ProcessEnv = {};

  beforeAll(() => {
    home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-tty-home-')));
    process.env.ACC_HOME = home;
    initAcc(process.cwd());
    setAcpEnabled(true);
    repo = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-tty-repo-'))), 'app');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    env = { ...process.env, ACC_HOME: home, ACC_ACP_KIRO: `${process.execPath} ${FAKE}`, ACC_WEB_URL: 'http://127.0.0.1:9' };
  });

  afterAll(() => {
    if (saved.home === undefined) delete process.env.ACC_HOME;
    else process.env.ACC_HOME = saved.home;
  });

  const decisions = () => {
    const db = openDatabase(path.join(home, 'acc.db'));
    try {
      return listAcpPermissions(db).map((card) => [card.decision, card.decidedBy]);
    } finally {
      closeDatabase(db);
    }
  };

  it('y allows once and the file is written', async () => {
    const result = await runInPty(env, repo, 'write yes.txt', answerOnce('y\n'));
    if (result.timedOut) throw new Error(`timed out; output: ${JSON.stringify(result.output)}`);
    expect(result.code).toBe(0);
    expect(result.output).toMatch(/Allow Creating yes\.txt/);
    expect(readFileSync(path.join(repo, 'yes.txt'), 'utf8')).toBe('hi');
  });

  it('a allows for the session', async () => {
    const result = await runInPty(env, repo, 'write always.txt', answerOnce('a\n'));
    expect(result.code).toBe(0);
    expect(existsSync(path.join(repo, 'always.txt'))).toBe(true);
    expect(decisions()).toContainEqual(['allow_session', 'cli']);
  });

  it('n, Enter and a stray letter reject', async () => {
    for (const [name, keys] of [
      ['no.txt', 'n\n'],
      ['enter.txt', '\n'],
      ['other.txt', 'x\n'],
    ] as const) {
      const result = await runInPty(env, repo, `write ${name}`, answerOnce(keys));
      expect(result.timedOut, name).toBe(false);
      expect(existsSync(path.join(repo, name)), name).toBe(false);
      expect(result.output, name).toMatch(/rejected: Creating/);
    }
  });

  it('Ctrl-D (end of input) rejects instead of hanging', async () => {
    const result = await runInPty(env, repo, 'write eof.txt', answerOnce('\x04'));
    expect(result.timedOut).toBe(false);
    expect(existsSync(path.join(repo, 'eof.txt'))).toBe(false);
  });

  it('Ctrl-C at the prompt stops the session and exits with 130', async () => {
    const result = await runInPty(env, repo, 'write ctrlc.txt', answerOnce('\x03'));
    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(130);
    expect(existsSync(path.join(repo, 'ctrlc.txt'))).toBe(false);
    expect(result.output).toMatch(/Stopping the session/);
  });
});
