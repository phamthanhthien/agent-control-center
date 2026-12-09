'use client';

import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Decoration, Diff, Hunk, parseDiff, type HunkData, type HunkTokens, type TokenNode } from 'react-diff-view';
import 'react-diff-view/style/index.css';
import { hiddenBetween, hunkSide, placeLines } from '@/features/console/lib/changes-view';
import { langForPath, tokenize } from '@/lib/highlight';
import { useV } from '@/lib/i18n/use-i18n';

export type DiffLayout = 'unified' | 'split';

/** Colour tokens of every hunk, once Shiki has loaded. Null while it loads, for a language it has no grammar for, or when it fails. */
function useDiffTokens(hunks: HunkData[], filePath: string): HunkTokens | null {
  const lang = langForPath(filePath);
  const [result, setResult] = useState<{ hunks: HunkData[]; tokens: HunkTokens | null } | null>(null);
  useEffect(() => {
    if (!lang || hunks.length === 0) return;
    let live = true;
    (async () => {
      const table: HunkTokens = { old: [], new: [] };
      for (const hunk of hunks) {
        for (const side of ['old', 'new'] as const) {
          const { numbers, text } = hunkSide(hunk, side);
          if (numbers.length === 0) continue;
          const lines = await tokenize(text, lang);
          if (!lines) continue;
          placeLines(table[side], numbers, lines as never);
        }
      }
      return table;
    })()
      .then((tokens) => live && setResult({ hunks, tokens }))
      .catch(() => live && setResult({ hunks, tokens: null }));
    return () => {
      live = false;
    };
  }, [hunks, lang]);
  return result?.hunks === hunks ? result.tokens : null;
}

/** A diff of one file: unified or split, coloured by Shiki, with the unchanged stretches between hunks folded into one row. */
export function DiffView({ text, filePath, layout }: { text: string; filePath: string; layout: DiffLayout }) {
  const v = useV();
  const file = useMemo(() => {
    try {
      return parseDiff(text, { nearbySequences: 'zip' })[0] ?? null;
    } catch {
      return null;
    }
  }, [text]);
  const hunks = useMemo(() => file?.hunks ?? [], [file]);
  const tokens = useDiffTokens(hunks, filePath);
  if (!file) return <pre className="mono overflow-auto p-2.5 text-xs">{text}</pre>;
  if (hunks.length === 0) return <p className="px-3 py-2.5 text-xs text-muted-foreground">{v('chg_rename_only')}</p>;
  return (
    <div className="acc-diff acc-diff-changes text-xs" data-diff-layout={layout}>
      <Diff
        viewType={layout}
        diffType={file.type}
        hunks={hunks}
        gutterType="default"
        tokens={tokens}
        renderToken={(token: TokenNode, renderDefault, index) =>
          token.type === 'colour' ? (
            <span key={index} className="acc-shiki-tok" style={token.style as CSSProperties | undefined}>
              {token.value}
            </span>
          ) : (
            renderDefault(token, index)
          )
        }
      >
        {(list) =>
          list.flatMap((hunk, i) => {
            const before = list[i - 1];
            const gap = before ? hiddenBetween(before, hunk) : 0;
            return [
              ...(gap > 0
                ? [
                    <Decoration key={`gap-${hunk.content}`} className="acc-diff-gap">
                      {v('chg_unchanged', { n: gap })}
                    </Decoration>,
                  ]
                : []),
              <Hunk key={hunk.content} hunk={hunk} />,
            ];
          })
        }
      </Diff>
    </div>
  );
}
