'use client';

import Link from 'next/link';
import { CopyButton } from '@/components/acc/confirm';
import { Icon } from '@/components/acc/icon';
import { useV } from '@/components/acc/i18n';
import { R } from '@/components/acc/redact';
import { L } from '@/components/acc/i18n';
import { setContentRecording } from '@/lib/actions';
import { S } from '@/lib/dict/sessions';
import { useState, useTransition } from 'react';
import { usePrefs } from '@/lib/prefs';
import type { SettingsData } from '@/lib/data/system';

const OPT =
  'inline-flex h-7 items-center gap-1.5 rounded-sm px-3 text-[13px] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const OPT_PLAIN = 'h-7 rounded-sm px-3 text-[13px] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function ContentRow({ row }: { row: SettingsData['content'][number] }) {
  const [on, setOn] = useState(row.on);
  const [pending, start] = useTransition();
  const kb = row.bytes / 1024;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <span className="mono text-[13px]">
        <R kind="repo">{row.workspace}</R>
      </span>
      <span className="text-xs text-muted-foreground">
        {row.sessions} sessions · {row.records} records · {kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`}
      </span>
      <button
        type="button"
        className="sw ml-auto"
        role="switch"
        aria-checked={on}
        aria-label={`Session content for ${row.workspace}`}
        disabled={pending}
        onClick={() => {
          const next = !on;
          setOn(next);
          start(async () => {
            const result = await setContentRecording(row.workspace, next);
            if (!result.ok) setOn(!next);
          });
        }}
      >
        <span />
      </button>
    </li>
  );
}

export type SettingsPart = 'display' | 'privacy' | 'system' | 'about';

/** Settings pages that are built from the old single Settings page: Display, Privacy, Paths & database, About. */
export function SettingsView({ data, part }: { data: SettingsData; part: SettingsPart }) {
  const v = useV();
  const [prefs, setPrefs] = usePrefs();
  const title = v(part === 'display' ? 'di_title' : part === 'privacy' ? 'pr_title' : part === 'system' ? 'sy_title' : 'ab_title');
  const sub = v(part === 'display' ? 'di_sub' : part === 'privacy' ? 'pr_sub' : part === 'system' ? 'sy_sub' : 'ab_sub');
  const { machine, sample } = data;
  return (
    <div data-page="settings" className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-[13px] text-muted-foreground">{sub}</p>
      </div>

      {/* Appearance */}
      {part === 'display' ? (
        <section className="card" aria-labelledby="h-app">
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <Icon n="sun" />
            <h2 id="h-app" className="text-[15px] font-semibold">
              Appearance
            </h2>
          </div>
          <div className="divide-y">
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Theme</p>
                <p className="text-xs text-muted-foreground">
                  System follows the OS (<span className="mono">prefers-color-scheme</span>) and is the default. Light and Dark override it.
                </p>
              </div>
              <div className="flex rounded-md border bg-muted p-0.5" role="group" aria-label="Theme">
                {(
                  [
                    ['system', 'monitor', 'System'],
                    ['light', 'sun', 'Light'],
                    ['dark', 'moon', 'Dark'],
                  ] as const
                ).map(([val, icon, label]) => (
                  <button
                    key={val}
                    type="button"
                    data-pref="theme"
                    data-val={val}
                    aria-pressed={prefs.theme === val}
                    onClick={() => setPrefs({ theme: val })}
                    className={OPT}
                  >
                    <Icon n={icon} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Language</p>
                <p className="text-xs text-muted-foreground">
                  Vietnamese and English. The sidebar and top bar switch on every page.{' '}
                  <Link href="/" className="text-primary hover:underline">
                    Overview
                  </Link>{' '}
                  shows a fully translated page.
                </p>
              </div>
              <div className="flex rounded-md border bg-muted p-0.5" role="group" aria-label="Language">
                {(
                  [
                    ['vi', 'Tiếng Việt'],
                    ['en', 'English'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    data-pref="lang"
                    data-val={val}
                    aria-pressed={prefs.locale === val}
                    onClick={() => setPrefs({ locale: val })}
                    className={OPT}
                  >
                    <Icon n="globe" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Density</p>
                <p className="text-xs text-muted-foreground">Table row height: Default 40 px, Compact 32 px. Try it, then open any table.</p>
              </div>
              <div className="flex rounded-md border bg-muted p-0.5" role="group" aria-label="Density">
                {(
                  [
                    ['default', 'Default'],
                    ['compact', 'Compact'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    data-pref="density"
                    data-val={val}
                    aria-pressed={prefs.density === val}
                    onClick={() => setPrefs({ density: val })}
                    className={OPT_PLAIN}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="overflow-hidden border-t">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Preview row</th>
                  <th className="th">Status</th>
                  <th className="th">Rules</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="td mono">{sample ? <R kind="repo">{sample.id}</R> : '—'}</td>
                  <td className="td">
                    {sample ? (
                      sample.status === 'synced' ? (
                        <span className="chip st-synced">
                          <Icon n="check" />
                          Synced
                        </span>
                      ) : (
                        <span className="chip st-drift">
                          <Icon n="alert" />
                          Drift
                        </span>
                      )
                    ) : (
                      <span className="chip st-disabled">
                        <Icon n="minus" />
                        No workspaces
                      </span>
                    )}
                  </td>
                  <td className="td mono">{sample?.rulesVersion ?? '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Redact (Display) */}
      {part === 'display' ? (
        <section className="card" aria-labelledby="h-red">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
            <div className="max-w-xl min-w-0">
              <h2 id="h-red" className="text-[13px] font-medium">
                {v('di_redact')}
              </h2>
              <p className="text-xs text-muted-foreground">{v('di_redact_h')}</p>
              <p className="mt-2 text-xs">
                Live preview: <span className="mono">{sample ? <R kind="repo">{sample.id}</R> : '—'}</span> on{' '}
                <span className="mono">{data.hostname ? <R kind="machine">{data.hostname}</R> : '—'}</span>
              </p>
            </div>
            <button
              type="button"
              className="sw"
              role="switch"
              aria-checked={prefs.redact}
              data-pref="redact"
              aria-label={v('di_redact')}
              onClick={() => setPrefs({ redact: !prefs.redact })}
            >
              <span />
            </button>
          </div>
        </section>
      ) : null}

      {/* Telemetry (Privacy) */}
      {part === 'privacy' ? (
        <section className="card" aria-labelledby="h-pri">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
            <div className="max-w-xl min-w-0">
              <h2 id="h-pri" className="text-[13px] font-medium">
                Telemetry
              </h2>
              <p className="text-xs text-muted-foreground">
                Record agent sessions, MCP calls and drift events in the local database. Prompts and code are recorded separately, see Session content below.
                Nothing leaves this machine. Off means the Sessions page stays empty.
              </p>
            </div>
            <button
              type="button"
              className="sw"
              role="switch"
              aria-checked={prefs.telemetry}
              data-pref="telemetry"
              aria-label="Telemetry"
              onClick={() => setPrefs({ telemetry: !prefs.telemetry })}
            >
              <span />
            </button>
          </div>
        </section>
      ) : null}

      {/* Session content (Privacy) */}
      {part === 'privacy' ? (
        <section className="card" aria-labelledby="h-content">
          <div className="border-b px-4 py-3">
            <h2 id="h-content" className="text-[15px] font-semibold">
              <L t={{ en: 'Session content', vi: 'Nội dung phiên' }} />
            </h2>
            <p className="max-w-2xl text-xs text-muted-foreground">
              <L
                t={{
                  en: 'ACC records prompts, agent replies, tool input and output, and code changes of each session, per repo. Secrets are redacted before anything is written. Content stays on this machine, is deleted after 30 days, and is never synced to a team server.',
                  vi: 'ACC ghi lại prompt, câu trả lời của agent, đầu vào/đầu ra của tool và thay đổi code của từng phiên, theo từng repo. Secret được che trước khi ghi. Nội dung chỉ nằm trên máy này, tự xoá sau 30 ngày và không bao giờ được đồng bộ lên server của team.',
                }}
              />
            </p>
          </div>
          {data.content.length === 0 ? (
            <p className="px-4 py-3 text-xs text-muted-foreground">
              <L t={S['c.none']!} />
            </p>
          ) : (
            <ul className="divide-y">
              {data.content.map((row) => (
                <ContentRow key={row.workspace} row={row} />
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
            <span className="mono">{data.contentDir}</span>
            <span>·</span>
            <span className="mono rounded-sm border bg-muted px-1.5 py-0.5 text-foreground">acc content purge --workspace &lt;id&gt; --yes</span>
            <CopyButton text="acc content purge --workspace <id> --yes" />
          </div>
        </section>
      ) : null}

      {/* Paths */}
      {part === 'system' ? (
        <>
          <section className="card" aria-labelledby="h-path">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Icon n="db" />
                <h2 id="h-path" className="text-[15px] font-semibold">
                  Paths
                </h2>
              </div>
              <span className="tag">
                <Icon n="lock" className="size-3" />
                Read-only
              </span>
            </div>
            <dl className="divide-y text-[13px]">
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Database</dt>
                <dd className="mono flex flex-1 items-center gap-2">
                  {data.dbPath}
                  <CopyButton text={data.dbPath} />
                </dd>
                <dd className="text-xs text-muted-foreground">{data.dbInfo ?? 'Not created yet'}</dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Registry</dt>
                <dd className="mono flex flex-1 items-center gap-2">
                  {data.registryPath ? (
                    <>
                      <R>{data.registryPath}</R>
                      <CopyButton text={data.registryPath} />
                    </>
                  ) : (
                    '—'
                  )}
                </dd>
                <dd>
                  {data.registryPath ? (
                    <span className="chip st-synced">
                      <Icon n="check" />
                      Found
                    </span>
                  ) : (
                    <span className="chip st-error">
                      <Icon n="x" />
                      Not found
                    </span>
                  )}
                </dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Registry contents</dt>
                <dd className="mono flex-1 text-xs">{data.registryContents.length ? data.registryContents.join(' ') : '—'}</dd>
                <dd className="text-xs text-muted-foreground">{data.counts ?? '—'}</dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              To change a path run <span className="mono rounded-sm border bg-muted px-1.5 py-0.5 text-foreground">acc init --registry &lt;path&gt;</span>
              <CopyButton text="acc init --registry <path>" />
            </div>
          </section>

          {/* MCP */}
          <section className="card" aria-labelledby="h-mcp">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Icon n="server" />
                <h2 id="h-mcp" className="text-[15px] font-semibold">
                  MCP server
                </h2>
              </div>
              <Link href="/library/mcp" className="text-xs text-primary hover:underline">
                MCP &amp; Hooks
              </Link>
            </div>
            <dl className="divide-y text-[13px]">
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">stdio</dt>
                <dd className="flex-1">
                  <span className="chip st-synced">
                    <Icon n="check" />
                    Ready
                  </span>{' '}
                  <span className="ml-2 text-xs text-muted-foreground">started by each agent as a child process, no port</span>
                </dd>
                <dd className="mono text-xs">acc mcp</dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Last call</dt>
                <dd className="flex-1 text-xs">No calls recorded</dd>
                <dd className="text-xs text-muted-foreground">—</dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">HTTP port</dt>
                <dd className="flex flex-1 items-center gap-2">
                  <input className="inp mono w-24" defaultValue="3738" disabled aria-label="HTTP port" />
                  <span className="tag">Later</span>
                  <span className="text-xs text-muted-foreground">HTTP transport is not part of Phase 1. The port is reserved here for later.</span>
                </dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Dashboard</dt>
                <dd className="mono flex-1">{data.host}</dd>
                <dd className="text-xs text-muted-foreground">localhost only</dd>
              </div>
            </dl>
          </section>
        </>
      ) : null}

      {part === 'about' ? (
        <>
          {/* This machine */}
          <section className="card" aria-labelledby="h-mach">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Icon n="laptop" />
                <h2 id="h-mach" className="text-[15px] font-semibold">
                  This machine
                </h2>
              </div>
              <span className="tag">
                <Icon n="lock" className="size-3" />
                Detected at acc init, read-only
              </span>
            </div>
            <dl className="grid grid-cols-[10rem_1fr] gap-y-2 px-4 py-3 text-[13px]">
              <dt className="text-muted-foreground">Hostname</dt>
              <dd className="mono">{machine ? <R kind="machine">{machine.hostname}</R> : '—'}</dd>
              <dt className="text-muted-foreground">Operating system</dt>
              <dd>{machine?.os ?? '—'}</dd>
              <dt className="text-muted-foreground">Machine id</dt>
              <dd className="mono">{machine ? <R kind="machine">{machine.machineId}</R> : '—'}</dd>
              <dt className="text-muted-foreground">Node</dt>
              <dd className="mono">{machine?.node ?? '—'}</dd>
              <dt className="text-muted-foreground">Detected on</dt>
              <dd>
                {machine?.detectedOn ?? '—'} (<span className="mono">acc init</span>)
              </dd>
            </dl>
            <p className="border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              There is no manual machine setup. Other machines appear on the{' '}
              <Link href="/settings/machines" className="text-primary hover:underline">
                Machines page
              </Link>{' '}
              after they run <span className="mono">acc init</span>.
            </p>
          </section>

          {/* About */}
          <section className="card" aria-labelledby="h-about">
            <div className="flex items-center gap-2 border-b px-4 py-3">
              <Icon n="info" />
              <h2 id="h-about" className="text-[15px] font-semibold">
                About
              </h2>
            </div>
            <dl className="grid grid-cols-[10rem_1fr] gap-y-2 px-4 py-3 text-[13px]">
              <dt className="text-muted-foreground">acc CLI / web</dt>
              <dd className="mono">{data.version}</dd>
              <dt className="text-muted-foreground">Rule set</dt>
              <dd className="mono">
                {data.rulesVersion ? `rules@${data.rulesVersion}` : '—'}{' '}
                <Link href="/library/versions" className="ml-2 font-sans text-xs text-primary hover:underline">
                  Versions
                </Link>
              </dd>
              <dt className="text-muted-foreground">Spec</dt>
              <dd className="mono">{data.spec ?? '—'}</dd>
              <dt className="text-muted-foreground">Keyboard</dt>
              <dd>
                <span className="kbd">⌘K</span> palette · <span className="kbd">g</span> <span className="kbd">o</span> overview ·{' '}
                <span className="kbd">?</span> shortcuts
              </dd>
            </dl>
          </section>
        </>
      ) : null}
    </div>
  );
}
