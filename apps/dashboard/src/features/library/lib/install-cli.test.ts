import { describe, expect, it } from 'vitest';
import { installCliCommand, shellArg } from './install-cli';

describe('installCliCommand', () => {
  it('quotes unsafe input and omits flags when everything is selected globally', () => {
    expect(shellArg('ok')).toBe('ok');
    expect(shellArg("it's")).toBe(`'it'\\''s'`);
    expect(
      installCliCommand('https://github.com/acme/skills', { select: ['skill:a', 'skill:b'], scope: 'global', loadMode: 'always', renames: {}, replace: [] }, 2)
    ).toBe('acc install https://github.com/acme/skills --yes');
    expect(
      installCliCommand('npx -y x', { select: ['skill:a'], scope: ['app'], loadMode: 'on-demand', renames: { 'skill:a': 'a-2' }, replace: ['skill:a'] }, 2)
    ).toBe("acc install 'npx -y x' --workspace app --on-demand --select skill:a --rename skill:a=a-2 --replace skill:a --yes");
  });
});
