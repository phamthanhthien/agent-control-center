import { describe, expect, it } from 'vitest';
import { shortPath, workspaceName } from './short-path';

describe('shortPath', () => {
  it('replaces the home folder with ~', () => {
    expect(shortPath('/Users/me/Personal/acc', '/Users/me')).toBe('~/Personal/acc');
    expect(shortPath('/Users/me', '/Users/me/')).toBe('~');
  });
  it('leaves a path outside home, a sibling folder and an empty home alone', () => {
    expect(shortPath('/srv/app', '/Users/me')).toBe('/srv/app');
    expect(shortPath('/Users/meow/app', '/Users/me')).toBe('/Users/meow/app');
    expect(shortPath('/x', '')).toBe('/x');
  });
  it('handles Windows paths, ignoring case and slash style', () => {
    expect(shortPath('C:\\Users\\Me\\Code\\acc', 'c:\\users\\me')).toBe('~/Code/acc');
  });
});

describe('workspaceName', () => {
  const known = [{ id: 'agent-control-center', path: '/Users/me/Personal/acc' }];
  it('keeps a registered id and maps an old one by folder name', () => {
    expect(workspaceName('agent-control-center', known)).toBe('agent-control-center');
    expect(workspaceName('acc', known)).toBe('agent-control-center');
    expect(workspaceName('other', known)).toBe('other');
  });
});
