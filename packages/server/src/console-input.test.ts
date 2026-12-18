import { describe, expect, it } from 'vitest';
import {
  isChangePath,
  parseCommit,
  parseDiscard,
  parseIdList,
  parseOrphan,
  parseRevert,
  parseRunsQuery,
  parseSideAsk,
  parseStartRun,
  parseSuggest,
} from './console-input.js';

describe('console input', () => {
  it('accepts a repo-relative path of 1 to 1024 characters without a NUL byte', () => {
    expect(isChangePath('src/a.ts')).toBe(true);
    for (const bad of ['', 'x'.repeat(1025), 'a\0b', 1, null]) expect(isChangePath(bad)).toBe(false);
  });

  it('parses revert, commit and suggest bodies', () => {
    expect(parseRevert({ path: 'a.ts' })).toEqual({ path: 'a.ts' });
    expect(parseRevert({ path: '' })).toBeNull();
    expect(parseRevert([])).toBeNull();
    expect(parseCommit({ paths: ['a'], message: 'm' })).toEqual({ paths: ['a'], message: 'm' });
    for (const bad of [
      { paths: [], message: 'm' },
      { paths: ['a'], message: '' },
      { paths: ['a'], message: 'x'.repeat(10_001) },
      { paths: [1], message: 'm' },
      null,
    ])
      expect(parseCommit(bad)).toBeNull();
    expect(parseCommit({ paths: Array.from({ length: 2001 }, () => 'a'), message: 'm' })).toBeNull();
    expect(parseSuggest({ paths: [] })).toEqual({ paths: [] });
    expect(parseSuggest({})).toBeNull();
  });

  it('parses a run start and the runs query', () => {
    expect(parseStartRun({ commandId: 'test:unit' })).toEqual({ commandId: 'test:unit' });
    for (const bad of [{ commandId: 'a b' }, { commandId: 'x'.repeat(41) }, {}, null]) expect(parseStartRun(bad)).toBeNull();
    expect(parseRunsQuery({})).toEqual({ commands: false, after: 0 });
    expect(parseRunsQuery({ commands: '1', run: 'r1', after: '7.9' })).toEqual({ commands: true, run: 'r1', after: 7 });
    expect(parseRunsQuery({ run: 'r1', after: '-3' })).toEqual({ commands: false, run: 'r1', after: 0 });
    expect(parseRunsQuery({ run: '../x' })).toBeNull();
  });

  it('parses a side question, a discard and an orphan discard', () => {
    expect(parseSideAsk({ text: 'Hi' })).toEqual({ text: 'Hi' });
    expect(parseSideAsk({ text: 'Hi', sideId: 's1', agent: 'kiro' })).toEqual({ text: 'Hi', sideId: 's1', agent: 'kiro' });
    for (const bad of [{ text: '' }, { text: '   ' }, { text: 'x'.repeat(8001) }, { text: 'a', sideId: '../x' }, { text: 'a', agent: '1x' }, null])
      expect(parseSideAsk(bad)).toBeNull();
    expect(parseDiscard(undefined)).toEqual({ discardChanges: false, deleteBranch: false });
    expect(parseDiscard({ deleteBranch: true })).toEqual({ discardChanges: false, deleteBranch: true });
    expect(parseDiscard({ discardChanges: 1 })).toBeNull();
    expect(parseOrphan({ workspace: 'acc', path: '/x' })).toEqual({ workspace: 'acc', path: '/x', discardChanges: false });
    for (const bad of [{ workspace: '', path: '/x' }, { workspace: 'acc' }, { workspace: 'acc', path: '/x', discardChanges: 'y' }])
      expect(parseOrphan(bad)).toBeNull();
  });

  it('parses an id list of 1 to 200 ids and drops repeats', () => {
    expect(parseIdList('a,b,a')).toEqual(['a', 'b']);
    for (const bad of [undefined, '', ',', 'a,../b']) expect(parseIdList(bad)).toBeNull();
    expect(parseIdList(Array.from({ length: 201 }, (_, i) => `s${i}`).join(','))).toBeNull();
  });
});
