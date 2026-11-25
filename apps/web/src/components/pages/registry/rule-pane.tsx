'use client';

import Link from 'next/link';
import { useState } from 'react';
import { HintLine } from '@/components/acc/i18n';
import { Icon } from '@/components/acc/icon';
import { Tip } from '@/components/acc/tip';
import type { RuleItem } from '@/lib/data/registry';
import { REGISTRY_DICT } from '@/lib/dict/registry';
import { MODE_ICON, Markdown, TARGET_META } from './parts';

const MODES: { id: RuleItem['activation']; blurb: string }[] = [
  { id: 'always', blurb: 'Loaded every session' },
  { id: 'glob', blurb: 'When files match' },
  { id: 'auto', blurb: 'Agent decides by description' },
  { id: 'manual', blurb: 'Invoked by name' },
];

/** Right-hand preview of library.html for one rule. */
export function RulePane({ rule }: { rule: RuleItem }) {
  const [out, setOut] = useState<'cursor' | 'kiro'>('cursor');
  const preview = rule.outputs[out];
  const fm = rule.frontmatter;
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="mono text-xs text-muted-foreground">{rule.path}</p>
          <h2 className="mt-1 text-xl font-semibold">{rule.title}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="mode">
              <Icon n={MODE_ICON[rule.activation] ?? 'asterisk'} className="size-3" />
              {rule.activation}
            </span>
            <Tip k="scope" className="tag">
              scope: {rule.scope}
            </Tip>
            <span className="tag">layer: —</span>
            <span className="tag mono">since {rule.since ?? '—'}</span>
            <span className="tag">priority {rule.priority}</span>
            <span className="tag">owner: {rule.owner ?? '—'}</span>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn" disabled aria-disabled="true" title="Coming later: rule authoring in the UI. Edit the file in registry/rules/ for now.">
            <Icon n="file" />
            Edit rule<span className="tag ml-1">Coming later</span>
          </button>
          <Link href={`/library/rules/${rule.id}`} className="btn">
            <Icon n="ext" />
            Full page
          </Link>
          <button className="btn" onClick={() => void navigator.clipboard?.writeText(rule.path)}>
            <Icon n="copy" />
            Copy path
          </button>
          <a className="btn btn-p" href={rule.editorUrl}>
            <Icon n="file" />
            Open in editor
          </a>
        </div>
      </div>

      <div className="flex items-center gap-3 rounded-lg border bg-muted/50 px-3 py-2 text-[13px]">
        <Icon n="lock" className="text-primary" />
        <p className="flex-1">
          <b>Locked badge example.</b> This rule is {rule.locked ? '' : 'not '}locked.{' '}
          <span className="text-muted-foreground">
            Locked rules (e.g. <span className="mono">security</span>) cannot be overridden by lower layers or <span className="mono">overrides</span>, and{' '}
            <span className="mono">acc lint</span> errors if one tries.
          </span>
        </p>
      </div>

      <div className="card p-4">
        <h3 className="text-[15px] font-semibold">
          Activation
          <Tip k="rulemode" />
        </h3>
        <HintLine t={REGISTRY_DICT['lib.act']} />
        <div className="mt-3 grid grid-cols-4 gap-2" role="radiogroup" aria-label="Activation mode (read-only in Phase 1)">
          {MODES.map((m) => {
            const on = m.id === rule.activation;
            return (
              <div
                key={m.id}
                role="radio"
                aria-checked={on}
                className={on ? 'rounded-md border border-primary bg-primary/10 p-2.5' : 'rounded-md border p-2.5 opacity-70'}
              >
                <p className={`flex items-center gap-1.5 text-[13px] font-medium ${on ? 'text-primary' : ''}`}>
                  <Icon n={MODE_ICON[m.id] ?? 'asterisk'} />
                  {m.id}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">{m.blurb}</p>
              </div>
            );
          })}
        </div>
        {rule.globs.length ? (
          <p className="mt-3 text-xs text-muted-foreground">
            globs: <span className="mono">{rule.globs.join(', ')}</span>
          </p>
        ) : null}
        <table className="mt-3 w-full border-collapse overflow-hidden rounded-md border text-[13px]">
          <thead>
            <tr>
              <th className="th">Target</th>
              <th className="th">Rendered as</th>
              <th className="th">Output</th>
            </tr>
          </thead>
          <tbody>
            {rule.targetRows.map((row) => (
              <tr key={row.id} className={row.enabled ? undefined : 'text-muted-foreground'}>
                <td className="td">{TARGET_META[row.id].label}</td>
                <td className="td">
                  {row.enabled ? (
                    <>
                      {row.renderedAs}
                      {row.renderedMono ? (
                        <>
                          {' '}
                          <span className="mono">{row.renderedMono}</span>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <span className="chip st-disabled">
                      <Icon n="minus" />
                      Disabled
                    </span>
                  )}
                </td>
                <td className={`td text-xs ${row.outputMono ? 'mono' : row.enabled ? 'text-muted-foreground' : ''}`}>{row.output}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h3 className="text-[15px] font-semibold">Frontmatter</h3>
              <HintLine t={REGISTRY_DICT['lib.fm']} />
            </div>
            <span className="chip st-synced shrink-0">
              <Icon n="check" />
              Valid (zod)
            </span>
          </div>
          <pre className="overflow-auto p-4 text-[12.5px] leading-5">
            <code>
              <span className="text-muted-foreground">---</span>
              {'\n'}
              {fm}
              {'\n'}
              <span className="text-muted-foreground">---</span>
            </code>
          </pre>
        </div>
        <div className="card">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h3 className="text-[15px] font-semibold">Rendered output</h3>
              <HintLine t={REGISTRY_DICT['lib.out']} />
            </div>
            <div className="seg" role="tablist">
              {(['cursor', 'kiro'] as const).map((k) => (
                <button key={k} role="tab" aria-selected={out === k} onClick={() => setOut(k)}>
                  {k === 'cursor' ? 'Cursor' : 'Kiro'}
                </button>
              ))}
            </div>
          </div>
          <p className="mono border-b px-4 py-2 text-xs text-muted-foreground">{preview.path}</p>
          <pre className="overflow-auto p-4 text-[12.5px] leading-5">{preview.content || preview.note}</pre>
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            Output of <span className="mono">adapter.render()</span> (preview only, nothing written).
          </p>
        </div>
      </div>

      <div className="card p-4">
        <h3 className="text-[15px] font-semibold">Body</h3>
        <HintLine t={REGISTRY_DICT['lib.body']} />
        <Markdown html={rule.bodyHtml} className="mt-2 max-w-[72ch] space-y-2 text-sm leading-6 [&_ul]:text-muted-foreground" />
      </div>
    </div>
  );
}
