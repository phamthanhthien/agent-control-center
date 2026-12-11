import { describe, expect, it } from 'vitest';
import { toKebab } from '../install/discover.js';
import { serverIdFromPackage } from '../install/mcp.js';
import { mergeMarkedRegion, updateExcludeBlock } from '../config/delivery.js';
import {
  hasBetween,
  replaceBetween,
  replacePrivateBlocks,
  stripHtmlComments,
  trimChars,
  trimEndChars,
  trimStartChars,
  trimTrailingSeparators,
  trimTrailingSlashes,
} from './linear.js';

const BIG = 200_000;

function fast<T>(run: () => T, ms = 500): T {
  const started = performance.now();
  const result = run();
  expect(performance.now() - started).toBeLessThan(ms);
  return result;
}

describe('trim helpers', () => {
  it('trim only the listed characters', () => {
    expect(trimEndChars('a//', '/')).toBe('a');
    expect(trimEndChars('abc', '/')).toBe('abc');
    expect(trimEndChars('///', '/')).toBe('');
    expect(trimStartChars('--a-', '-')).toBe('a-');
    expect(trimChars('--a--', '-')).toBe('a');
    expect(trimTrailingSlashes('/a/b//')).toBe('/a/b');
    expect(trimTrailingSeparators('C:\\a\\b\\/')).toBe('C:\\a\\b');
  });

  it('finish fast on a long run of the trimmed character with a different last character', () => {
    fast(() => trimTrailingSlashes(`${'/'.repeat(BIG)}x`));
    fast(() => trimChars(`${'-'.repeat(BIG)}x${'-'.repeat(BIG)}`, '-'));
    fast(() => trimTrailingSeparators(`${'\\/'.repeat(BIG)}x`));
  });
});

describe('replaceBetween', () => {
  it('replaces every region and keeps the text around them', () => {
    expect(replaceBetween('a[x]b[y]c', '[', ']', '_')).toBe('a_b_c');
    expect(replaceBetween('a[x]b[y]c', '[', ']', '_', { firstOnly: true })).toBe('a_b[y]c');
    expect(replaceBetween('a[x]\nb', '[', ']', '_', { eatNewline: true })).toBe('a_b');
  });

  it('closes a region at the nearest end marker', () => {
    expect(replaceBetween('[a]b]', '[', ']', '_')).toBe('_b]');
  });

  it('leaves an unclosed begin marker and the rest untouched', () => {
    expect(replaceBetween('a[b[c', '[', ']', '_')).toBe('a[b[c');
    expect(replaceBetween('a[x]b[c', '[', ']', '_')).toBe('a_b[c');
  });

  it('ignores ASCII case only when asked', () => {
    expect(replaceBetween('<PRIVATE>x</Private>y', '<private>', '</private>', '_')).toBe('<PRIVATE>x</Private>y');
    expect(replacePrivateBlocks('<PRIVATE>x</Private>y<private>z</private>', '_')).toBe('_y_');
  });

  it('keeps indexes right with characters whose lower case is longer', () => {
    expect(replacePrivateBlocks('İ<private>x</private>İ', '_')).toBe('İ_İ');
  });

  it('is linear on many unclosed begin markers', () => {
    const text = '<private>'.repeat(BIG);
    expect(fast(() => replacePrivateBlocks(text, '_'))).toBe(text);
    const closed = `${'<private>'.repeat(BIG)}</private>`;
    expect(fast(() => replacePrivateBlocks(closed, '_'))).toBe('_');
  });

  it('reports whether a region exists', () => {
    expect(hasBetween('a<!-- x -->b', '<!--', '-->')).toBe(true);
    expect(hasBetween('a-->b<!--', '<!--', '-->')).toBe(false);
  });
});

describe('stripHtmlComments', () => {
  it('removes comments, including ones that would be rebuilt from the leftovers', () => {
    expect(stripHtmlComments('a<!-- x -->b')).toBe('ab');
    expect(stripHtmlComments('<!<!-- x -->-- y -->z')).not.toContain('<!--');
    expect(stripHtmlComments('<!--<!-- x -->-->z')).toBe('-->z');
  });

  it('is fast on a long unclosed comment', () => {
    fast(() => stripHtmlComments(`<!--${'<!--'.repeat(BIG)}`));
  });
});

describe('callers of the linear helpers', () => {
  it('toKebab and serverIdFromPackage trim hyphens and survive a long run', () => {
    expect(toKebab('--My File!!.md')).toBe('my-file');
    expect(serverIdFromPackage('@scope/--Server Files--@1.2.3')).toBe('server-files');
    expect(serverIdFromPackage('@scope/server-files')).toBe('server-files');
    fast(() => toKebab(`${'-'.repeat(BIG)}a`));
    fast(() => serverIdFromPackage(`${'-'.repeat(BIG)}!`));
  });

  it('mergeMarkedRegion replaces a region or appends one', () => {
    expect(mergeMarkedRegion('top\n<a>\nold\n<b>\nend\n', '<a>', '<b>', 'new')).toBe('top\n<a>\nnew\n<b>\nend\n');
    expect(mergeMarkedRegion('top  \n\n', '<a>', '<b>', 'new')).toBe('top\n\n<a>\nnew\n<b>\n');
    expect(mergeMarkedRegion('top.x', 'a.', 'b*', 'n')).toBe('top.x\n\na.\nn\nb*\n');
    fast(() => mergeMarkedRegion(`${' '.repeat(BIG)}x`, '<a>', '<b>', 'new'));
    fast(() => mergeMarkedRegion('<a>'.repeat(BIG), '<a>', '<b>', 'new'));
  });

  it('updateExcludeBlock rewrites its own block and keeps other lines', () => {
    const first = updateExcludeBlock('node_modules\n', ['b', 'a']);
    const second = updateExcludeBlock(first, ['c']);
    expect(second.startsWith('node_modules\n')).toBe(true);
    expect(second).toContain('c');
    expect(second).not.toContain('\na\n');
    fast(() => updateExcludeBlock(`${' \n'.repeat(BIG)}x`, ['a']));
  });
});
