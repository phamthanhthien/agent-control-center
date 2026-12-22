import { describe, expect, it } from 'vitest';
import { parseDiff } from 'react-diff-view';
import { editorUrl, filterFiles, hiddenBetween, hunkSide, placeLines, splitPath } from './changes-view';

const DIFF = `diff --git a/a.txt b/a.txt
--- a/a.txt
+++ b/a.txt
@@ -1,3 +1,3 @@
 one
-two
+TWO
 three
@@ -20,2 +20,3 @@
 x
+y
 z
`;

describe('splitPath', () => {
  it('separates the folder from the file name', () => {
    expect(splitPath('src/app/page.tsx')).toEqual({ dir: 'src/app/', name: 'page.tsx' });
    expect(splitPath('README.md')).toEqual({ dir: '', name: 'README.md' });
  });
});

describe('filterFiles', () => {
  const files = [{ turns: [1, 2] }, { turns: [1] }, { turns: [] }, { turns: [2] }];
  it('keeps everything for the whole session', () => {
    expect(filterFiles(files, 'all', 2)).toHaveLength(4);
  });
  it('keeps the files edited in the last turn only', () => {
    expect(filterFiles(files, 'last', 2)).toEqual([{ turns: [1, 2] }, { turns: [2] }]);
  });
  it('shows everything while there is no turn yet', () => {
    expect(filterFiles(files, 'last', 0)).toHaveLength(4);
  });
});

describe('editorUrl', () => {
  it('builds the link of the editor on macOS, Linux and Windows paths', () => {
    expect(editorUrl('cursor', '/Users/me/app', 'src/a b.ts')).toBe('cursor://file/Users/me/app/src/a%20b.ts');
    expect(editorUrl('kiro', 'C:\\Users\\me\\app\\', 'a.ts')).toBe('kiro://file/C:/Users/me/app/a.ts');
  });
  it('gives no link without a scheme or with a scheme that is not a plain name', () => {
    expect(editorUrl(null, '/r', 'a.ts')).toBeNull();
    expect(editorUrl('javascript:alert(1)//', '/r', 'a.ts')).toBeNull();
  });
});

describe('hunk sides and hidden lines', () => {
  const hunks = parseDiff(DIFF, { nearbySequences: 'zip' })[0]!.hunks;
  it('reads the old and the new side of a hunk with their line numbers', () => {
    expect(hunkSide(hunks[0]!, 'old')).toEqual({ numbers: [1, 2, 3], text: 'one\ntwo\nthree' });
    expect(hunkSide(hunks[0]!, 'new')).toEqual({ numbers: [1, 2, 3], text: 'one\nTWO\nthree' });
    expect(hunkSide(hunks[1]!, 'new')).toEqual({ numbers: [20, 21, 22], text: 'x\ny\nz' });
    expect(hunkSide(hunks[1]!, 'old')).toEqual({ numbers: [20, 21], text: 'x\nz' });
  });

  it('counts the unchanged lines between two hunks', () => {
    expect(hiddenBetween(hunks[0]!, hunks[1]!)).toBe(16);
    expect(hiddenBetween({ oldStart: 5, oldLines: 3 }, { oldStart: 8 })).toBe(0);
  });

  it('places coloured lines by line number and ignores a line that has no colour', () => {
    const table: unknown[][] = [];
    placeLines(table as never, [20, 21], [[{ content: 'x', htmlStyle: { '--shiki-light': '#111' } }, { content: '!' }]]);
    expect(table[19]).toEqual([
      { type: 'colour', value: 'x', style: { '--shiki-light': '#111' } },
      { type: 'colour', value: '!' },
    ]);
    expect(table[20]).toBeUndefined();
  });
});
