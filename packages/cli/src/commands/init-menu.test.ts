import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { chooseWithMenu, parseKeys, pickTools, shouldShowMenu, summarize } from './init-menu.js';
import type { MenuGate } from './init-menu.js';
import { choiceFromMenu, detectMenuTools, targetsFromMenu } from './tool-detect.js';

const UP = '\x1b[A';
const DOWN = '\x1b[B';

function fakeStreams(): { input: PassThrough & { setRawMode: (mode: boolean) => void }; output: PassThrough; text: () => string; raw: boolean[] } {
  const raw: boolean[] = [];
  const input = Object.assign(new PassThrough(), { setRawMode: (mode: boolean): void => void raw.push(mode) });
  const output = new PassThrough();
  let written = '';
  output.on('data', (chunk: Buffer) => (written += chunk.toString()));
  return { input, output, text: () => written, raw };
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function fakeMachine(bins: string[]): { home: string; env: NodeJS.ProcessEnv } {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-menu-home-'));
  const bin = mkdtempSync(path.join(tmpdir(), 'acc-menu-bin-'));
  for (const name of bins) {
    const file = path.join(bin, process.platform === 'win32' ? `${name}.cmd` : name);
    writeFileSync(file, '#!/bin/sh\n');
    chmodSync(file, 0o755);
  }
  return { home, env: { PATH: bin } };
}

describe('parseKeys', () => {
  it('reads arrows, space, a, enter and cancel', () => {
    expect(parseKeys(`${UP}${DOWN} a\r`)).toEqual(['up', 'down', 'toggle', 'all', 'enter']);
    expect(parseKeys('\x1bOA\x1bOB')).toEqual(['up', 'down']);
    expect(parseKeys('\x1b')).toEqual(['cancel']);
    expect(parseKeys('\x03')).toEqual(['cancel']);
    expect(parseKeys('\r\n')).toEqual(['enter']);
  });
});

describe('detectMenuTools', () => {
  it('tells the IDE from the CLI', () => {
    const { home, env } = fakeMachine(['kiro-cli', 'cursor']);
    const found = detectMenuTools({ platform: process.platform, home, env, systemRoot: home })
      .filter((item) => item.found)
      .map((item) => item.id);
    expect(found).toEqual(['cursor-ide', 'kiro-cli']);
  });
  it('finds nothing on an empty machine', () => {
    const { home, env } = fakeMachine([]);
    expect(detectMenuTools({ platform: process.platform, home, env, systemRoot: home }).some((item) => item.found)).toBe(false);
  });
});

describe('pickTools', () => {
  const withHome = (): ReturnType<typeof detectMenuTools> => {
    const machine = fakeMachine(['kiro-cli', 'claude']);
    return detectMenuTools({ platform: process.platform, home: machine.home, env: machine.env, systemRoot: machine.home });
  };

  it('starts with the detected tools ticked and labels them', async () => {
    const { input, output, text } = fakeStreams();
    const done = pickTools(withHome(), { input, output });
    input.write('\r');
    expect(await done).toEqual(['kiro-cli', 'claude-code']);
    expect(text()).toContain('[x] Kiro CLI (detected)');
    expect(text()).toContain('[ ] Cursor IDE (not installed)');
    expect(withHome()).toHaveLength(7);
  });

  it('toggles with space, moves with arrows, and toggles all with a', async () => {
    const { input, output, raw } = fakeStreams();
    const done = pickTools(withHome(), { input, output });
    input.write(' '); // tick Cursor IDE
    await tick();
    input.write(`${DOWN}${DOWN}${DOWN} `); // untick Kiro CLI
    await tick();
    input.write('\r');
    expect(await done).toEqual(['cursor-ide', 'claude-code']);
    expect(raw).toEqual([true, false]);
  });

  it('a ticks everything, then unticks it', async () => {
    const { input, output } = fakeStreams();
    const done = pickTools(withHome(), { input, output });
    input.write('a');
    await tick();
    input.write('a');
    await tick();
    input.write('\r');
    expect(await done).toEqual([]);
  });

  it('wraps the cursor upward', async () => {
    const { input, output } = fakeStreams();
    const done = pickTools(withHome(), { input, output });
    input.write(`${UP} \r`); // last line: Hermes
    expect(await done).toEqual(['kiro-cli', 'claude-code', 'hermes']);
  });

  it.each(['\x1b', '\x03'])('cancels on %j', async (key) => {
    const { input, output, raw } = fakeStreams();
    const done = pickTools(withHome(), { input, output });
    input.write(key);
    expect(await done).toBeNull();
    expect(raw).toEqual([true, false]);
  });
});

describe('chooseWithMenu', () => {
  it('returns the ticked targets as a choice, and nothing on cancel', async () => {
    const a = fakeStreams();
    const first = chooseWithMenu({ input: a.input, output: a.output }, []);
    a.input.write('a');
    await tick();
    a.input.write('\r');
    const outcome = await first;
    expect(outcome.cancelled).toBe(false);
    if (!outcome.cancelled) expect(outcome.choice.chosen).toEqual(['cursor', 'kiro', 'claude-code', 'codex', 'hermes']);

    const b = fakeStreams();
    const second = chooseWithMenu({ input: b.input, output: b.output }, []);
    b.input.write('\x1b');
    expect(await second).toEqual({ cancelled: true });
  });

  it('maps IDE and CLI lines to one target', () => {
    expect(targetsFromMenu(['cursor-ide', 'cursor-cli', 'kiro-cli'])).toEqual(['cursor', 'kiro']);
    expect(choiceFromMenu([], ['codex']).chosen).toEqual(['codex']);
  });
});

describe('shouldShowMenu', () => {
  const tty: MenuGate = { explicitTargets: false, yes: false, json: false, noMenu: false, stdinTTY: true, stdoutTTY: true, ci: false };
  it('shows on an interactive terminal only', () => {
    expect(shouldShowMenu(tty)).toBe(true);
    expect(shouldShowMenu({ ...tty, stdinTTY: false })).toBe(false);
    expect(shouldShowMenu({ ...tty, stdoutTTY: false })).toBe(false);
    expect(shouldShowMenu({ ...tty, ci: true })).toBe(false);
    expect(shouldShowMenu({ ...tty, yes: true })).toBe(false);
    expect(shouldShowMenu({ ...tty, json: true })).toBe(false);
    expect(shouldShowMenu({ ...tty, noMenu: true })).toBe(false);
    expect(shouldShowMenu({ ...tty, explicitTargets: true })).toBe(false);
  });
});

describe('summarize', () => {
  it('lists what will be written', () => {
    const choice = choiceFromMenu([], ['kiro']);
    expect(summarize(choice, true).join('\n')).toContain('Setting up: kiro.');
    expect(summarize(choice, false).join('\n')).not.toContain('user-level');
    expect(summarize(choiceFromMenu([], []), true)[0]).toContain('Nothing selected');
  });
});
