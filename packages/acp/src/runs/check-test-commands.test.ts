import { describe, expect, it } from 'vitest';
// @ts-expect-error Plain ESM shared with the check-test-commands script.
import { cmdStringLiterals, findingsInLine, hasShellVarInString, scanSource, stripNodeCmdCalls } from '../../../../scripts/check-test-commands.mjs';

describe('check-test-commands', () => {
  it('strips nodeCmd payloads so JS semicolons are ignored', () => {
    expect(stripNodeCmdCalls(`cmd: nodeCmd("console.log(1); process.exit(3)")`)).toBe('cmd: nodeCmd()');
    expect(findingsInLine(`cmd: nodeCmd("console.log(1); process.exit(3)")`)).toEqual([]);
  });

  it('reads cmd/command string literals', () => {
    expect(cmdStringLiterals(`cmd: 'echo hi; exit 1'`)).toEqual(['echo hi; exit 1']);
    expect(cmdStringLiterals(`command: "sleep 30"`)).toEqual(['sleep 30']);
  });

  it('flags POSIX-only shell syntax on a line', () => {
    expect(findingsInLine(`cmd: 'echo hi; exit 1'`)).toEqual(expect.arrayContaining(['"; " in cmd/command string', 'exit N']));
    expect(findingsInLine(`cmd: 'pwd'`)).toContain('pwd');
    expect(findingsInLine(`cmd: 'echo $PORT'`)).toContain('$VAR');
    expect(findingsInLine(`cmd: 'sh -c "true"'`)).toContain('sh -c');
    expect(findingsInLine(`cmd: 'exit /b 3'`)).not.toContain('exit N');
    expect(findingsInLine(`cmd: 'a && b'`)).toEqual([]);
    expect(hasShellVarInString(`db.$sqlite.prepare('x')`)).toBe(false);
    expect(hasShellVarInString('`path ${home}/x`')).toBe(false);
    expect(hasShellVarInString(`'echo $PORT'`)).toBe(true);
  });

  it('allows an explicit opt-out comment', () => {
    expect(findingsInLine(`cmd: 'pwd' // acc-posix-only`)).toEqual([]);
  });

  it('ignores hits inside posix() and describe.skip() blocks', () => {
    const source = `
describe('cross', () => {
  it('bad', () => {
    const run = { cmd: 'pwd; exit 1' };
  });
});
posix('process groups', () => {
  it('ok', () => {
    const run = { cmd: 'sh -c "true"; exit 1' };
  });
});
describe.skip('windows skip', () => {
  it('ok', () => {
    const run = { cmd: 'pwd' };
  });
});
`;
    const problems = scanSource(source, 'sample.test.ts');
    expect(problems).toEqual([
      'sample.test.ts:4: POSIX-only test command (pwd)',
      'sample.test.ts:4: POSIX-only test command (exit N)',
      'sample.test.ts:4: POSIX-only test command ("; " in cmd/command string)',
    ]);
  });
});
