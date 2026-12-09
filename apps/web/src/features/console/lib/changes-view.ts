import type { ChangeData, HunkData, TokenNode } from 'react-diff-view';
import type { ChangeFile } from '@/features/console/server/changes';

/* Pure helpers of the Changes panel: file rows, the filter, editor links, and the line tables that let Shiki colour a diff. */

export type TurnFilter = 'all' | 'last';

/** `src/app/page.tsx` -> `{ dir: 'src/app/', name: 'page.tsx' }`. */
export function splitPath(file: string): { dir: string; name: string } {
  const at = file.lastIndexOf('/');
  return at < 0 ? { dir: '', name: file } : { dir: file.slice(0, at + 1), name: file.slice(at + 1) };
}

/** The files the filter keeps. "Last turn" keeps the files the agent edited in the last turn; files with no edit event stay out of it. */
export function filterFiles<T extends Pick<ChangeFile, 'turns'>>(files: T[], filter: TurnFilter, turns: number): T[] {
  if (filter === 'all' || turns === 0) return files;
  return files.filter((file) => file.turns.includes(turns));
}

/** `cursor://file/Users/me/app/a.ts`, or `kiro://file/C:/Users/me/app/a.ts` on Windows. Null without a scheme. */
export function editorUrl(scheme: string | null, root: string, file: string): string | null {
  if (!scheme || !/^[a-z][a-z0-9+.-]*$/.test(scheme)) return null;
  const full = `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/${file}`;
  return `${scheme}://file/${encodeURI(full.replace(/^\/+/, ''))}`;
}

export interface SideText {
  /** Line numbers of the side, one per line of `text`. */
  numbers: number[];
  text: string;
}

/** The lines of a hunk as one side of the file sees them: `old` is the context and the removed lines, `new` the context and the added ones. */
export function hunkSide(hunk: Pick<HunkData, 'changes'>, side: 'old' | 'new'): SideText {
  const numbers: number[] = [];
  const rows: string[] = [];
  for (const change of hunk.changes as ChangeData[]) {
    if (change.type === 'normal') {
      numbers.push(side === 'old' ? change.oldLineNumber : change.newLineNumber);
      rows.push(change.content);
    } else if ((change.type === 'delete') === (side === 'old')) {
      numbers.push(change.lineNumber);
      rows.push(change.content);
    }
  }
  return { numbers, text: rows.join('\n') };
}

/** A coloured piece of a line, in the token shape react-diff-view hands to `renderToken`. */
export interface ColourToken extends TokenNode {
  type: 'colour';
  value: string;
  /** CSS custom properties (`--shiki-light`, `--shiki-dark`) of the piece. */
  style?: Record<string, string>;
}

/** Put the tokenized lines of one side into the line table react-diff-view reads (`table[lineNumber - 1]`). */
export function placeLines(table: TokenNode[][], numbers: number[], lines: { content: string; htmlStyle?: Record<string, string> | string }[][]): void {
  numbers.forEach((number, index) => {
    const line = lines[index];
    if (!line) return;
    table[number - 1] = line.map((piece): ColourToken => ({
      type: 'colour',
      value: piece.content,
      ...(piece.htmlStyle && typeof piece.htmlStyle === 'object' ? { style: piece.htmlStyle } : {}),
    }));
  });
}

/** Lines hidden between two hunks, for the "N unchanged lines" row. */
export function hiddenBetween(previous: Pick<HunkData, 'oldStart' | 'oldLines'>, next: Pick<HunkData, 'oldStart'>): number {
  return Math.max(0, next.oldStart - (previous.oldStart + previous.oldLines));
}
