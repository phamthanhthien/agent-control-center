'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from '@acc/ui/components/button';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/acc/data-table';
import { CopyButton, Confirm, ConfirmBody } from '@/components/acc/confirm';
import { HintLine } from '@/components/acc/i18n';
import { Icon, type IconName } from '@/components/acc/icon';
import { R } from '@/components/acc/redact';
import { StatusBadge } from '@/components/acc/status-badge';
import { Tip } from '@/components/acc/tip';
import { SYSTEM_DICT } from '@/lib/dict/system';

const neutral = 'bg-muted text-muted-foreground';
const ok = 'bg-synced/15 text-synced';
const bad = 'bg-error/15 text-error';

function E({ icon, tone, title, text, cli, action }: { icon: IconName; tone: string; title: string; text: ReactNode; cli?: string; action?: ReactNode }) {
  return (
    <div className="card grid place-items-center gap-2 px-6 py-8 text-center">
      <span className={`grid size-11 place-items-center rounded-full ${tone}`}>
        <Icon n={icon} className="size-6" />
      </span>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      <p className="max-w-sm text-[13px] text-muted-foreground">{text}</p>
      {cli ? (
        <div className="mt-1 flex items-center gap-2 rounded-md border bg-muted px-3 py-1.5">
          <code className="mono text-xs">{cli}</code>
          <CopyButton text={cli} />
        </div>
      ) : null}
      {action ? <div className="mt-1 flex gap-2">{action}</div> : null}
    </div>
  );
}

const M = ({ children }: { children: ReactNode }) => <span className="mono">{children}</span>;

export function StatesView() {
  return (
    <div data-page="states" className="mx-auto max-w-[1200px] space-y-8">
      <div>
        <h1 className="text-xl font-semibold">UI states gallery</h1>
        <p className="text-[13px] text-muted-foreground">
          Design reference for the states every screen can end up in. Each state has an icon, one sentence, and a CLI hint or one action. Not a real page in the
          app.
        </p>
      </div>

      <section aria-labelledby="h-empty">
        <h2 id="h-empty" className="mb-3 text-[15px] font-semibold">
          Empty states
        </h2>
        <div className="grid gap-4 md:grid-cols-2" id="empty">
          <E
            icon="folder"
            tone={neutral}
            title="No workspaces yet"
            text="Add the first repo that should receive rules. ACC detects its stack and picks a profile."
            cli="acc workspace add ~/work/vnm/my-repo"
            action={
              <Button variant="default" render={<Link href="/settings/onboarding" />} nativeButton={false}>
                Start onboarding
              </Button>
            }
          />
          <E
            icon="check"
            tone={ok}
            title="No drift, all 5 workspaces synced"
            text={<R>Every generated file matches rules@1.3.0 on my-machine-01. Checked 2 minutes ago.</R>}
            cli="acc sync --all --dry-run"
            action={
              <Button type="button" variant="secondary">
                <Icon n="refresh" />
                Check again
              </Button>
            }
          />
          <E
            icon="activity"
            tone={neutral}
            title="No events yet"
            text="Events appear after the first sync, hook run or MCP call. Telemetry stores metadata only."
            cli="acc sync --all"
            action={
              <Button variant="secondary" render={<Link href="/settings" />} nativeButton={false}>
                Telemetry settings
              </Button>
            }
          />
          <E
            icon="server"
            tone={neutral}
            title="MCP server is not running"
            text={
              <>
                No agent has started <M>acc mcp</M> yet, so there are no calls to show. Agents start it on demand through stdio.
              </>
            }
            cli="acc mcp --check"
            action={
              <Button variant="secondary" render={<Link href="/library/mcp" />} nativeButton={false}>
                Open MCP &amp; Hooks
              </Button>
            }
          />
        </div>
      </section>

      <section aria-labelledby="h-err">
        <h2 id="h-err" className="mb-3 text-[15px] font-semibold">
          Error states
        </h2>
        <div className="grid gap-4 md:grid-cols-2" id="err">
          <E
            icon="db"
            tone={bad}
            title="Database is locked"
            text={
              <>
                <M>~/.acc/acc.db</M> is held by another process (an <M>acc sync</M> is probably running). The dashboard retries every 5 seconds and stays
                read-only.
              </>
            }
            cli="acc doctor"
            action={
              <Button type="button" variant="secondary">
                <Icon n="refresh" />
                Retry now
              </Button>
            }
          />
          <E
            icon="folder"
            tone={bad}
            title="Registry not found"
            text={
              <>
                <M>~/code/agent-control-center/registry</M> does not exist on this machine. Pull the repo or point ACC to the new location.
              </>
            }
            cli="acc init --registry <path>"
            action={
              <Button variant="secondary" render={<Link href="/settings" />} nativeButton={false}>
                Open Settings
              </Button>
            }
          />
          <E
            icon="alert"
            tone={bad}
            title="Adapter failed to render"
            text={
              <>
                Kiro could not render <M>framework/nextjs-app-router</M>: invalid <M>globs</M> in frontmatter (line 4). No files were written for this adapter;
                others are unaffected.
              </>
            }
            cli="acc lint framework/nextjs-app-router"
            action={
              <>
                <Button variant="secondary" render={<Link href="/library/rules" />} nativeButton={false}>
                  View rule
                </Button>
                <Button type="button" variant="secondary">
                  Copy error
                </Button>
              </>
            }
          />
          <E
            icon="plug"
            tone={bad}
            title="MCP disconnected"
            text={
              <>
                The Cursor MCP client lost the connection to <M>acc</M> 3 minutes ago. Rules marked auto or manual cannot be fetched until it reconnects.
                File-based rules still work.
              </>
            }
            cli="acc mcp --check"
            action={
              <>
                <Button variant="secondary" render={<Link href="/library/mcp" />} nativeButton={false}>
                  Open MCP &amp; Hooks
                </Button>
                <Button type="button" variant="secondary">
                  <Icon n="refresh" />
                  Recheck
                </Button>
              </>
            }
          />
        </div>
      </section>

      <section aria-labelledby="h-load">
        <h2 id="h-load" className="mb-3 text-[15px] font-semibold">
          Loading
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card overflow-hidden">
            <div className="relative h-0.5 overflow-hidden bg-muted">
              <i className="skel absolute inset-y-0 left-0 w-1/3" style={{ background: 'var(--primary)', borderRadius: 0 }} />
            </div>
            <div className="border-b px-4 py-3">
              <div className="skel h-4 w-40" />
            </div>
            <Table aria-busy="true" aria-label="Loading workspaces">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">Status</TableHead>
                  <TableHead>Workspace</TableHead>
                  <TableHead className="w-20">Rules</TableHead>
                  <TableHead className="w-28">Last sync</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody id="skrows">
                {Array.from({ length: 5 }, (_, i) => (
                  <TableRow key={i}>
                    <TableCell>
                      <div className="skel h-5 w-20" style={{ borderRadius: 9999 }} />
                    </TableCell>
                    <TableCell>
                      <div className="skel h-4" style={{ width: `${60 + ((i * 37) % 35)}%` }} />
                    </TableCell>
                    <TableCell>
                      <div className="skel h-4 w-10" />
                    </TableCell>
                    <TableCell>
                      <div className="skel h-4 w-16" />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
              Table skeleton: rows match final column widths. A 2 px top bar shows background refetch while old data stays visible.
            </p>
          </div>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              {[0, 1].map((i) => (
                <div key={i} className="card space-y-2 p-4">
                  <div className="skel h-3 w-24" />
                  <div className="skel h-7 w-16" />
                  <div className="skel h-3 w-32" />
                </div>
              ))}
            </div>
            <div className="card flex items-center gap-3 p-4">
              <Icon n="loader" className="animate-spin text-running" />
              <div className="flex-1">
                <p className="text-[13px] font-medium">
                  Syncing{' '}
                  <span className="mono">
                    <R>example-repo</R>
                  </span>
                  …
                </p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                  <i className="block h-full w-2/3 rounded-full bg-running" />
                </div>
              </div>
              <span className="mono text-xs text-muted-foreground tabular-nums">16 / 24 files</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Under <span className="mono">prefers-reduced-motion</span> the pulse stops and the spinner becomes a static icon with a pulsing dot.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="h-tip">
        <h2 id="h-tip" className="text-[15px] font-semibold">
          Tooltips &amp; hints
        </h2>
        <HintLine t={SYSTEM_DICT['hint.st.tip']} className="mb-3 text-xs text-muted-foreground" />
        <div className="grid gap-4 md:grid-cols-3">
          <div className="card space-y-3 p-4">
            <p className="lbl">Live (hover or Tab to it)</p>
            <p className="text-[13px]">
              Delivery
              <Tip k="delivery" /> · Content mode
              <Tip k="content" /> ·{' '}
              <StatusBadge kind="drift" tip="st_drift">
                <Icon n="alert" />
                Drift 3
              </StatusBadge>
            </p>
            <p className="text-xs text-muted-foreground">
              Appears after about 150 ms on hover and at once on keyboard focus. Escape, blur or leaving the trigger hides it. Tap toggles on touch.
            </p>
          </div>
          <div className="card space-y-3 p-4">
            <p className="lbl">Hover state (static copy)</p>
            <div className="flex items-center gap-1 text-[13px]">
              Delivery{' '}
              <span className="tip-i" style={{ color: 'var(--foreground)' }}>
                <Icon n="info" />
              </span>
            </div>
            <div className="acc-tip acc-tip-demo" role="presentation">
              <b>Delivery</b>: how generated files live in the repo. <b>local</b>: kept out of git through <code>.git/info/exclude</code>. <b>committed</b>:
              generated files are committed.
            </div>
          </div>
          <div className="card space-y-3 p-4">
            <p className="lbl">Keyboard focus state (static copy)</p>
            <div className="flex items-center gap-1 text-[13px]">
              Content mode{' '}
              <span className="tip-i" style={{ outline: '2px solid var(--ring)', outlineOffset: 2, color: 'var(--foreground)' }}>
                <Icon n="info" />
              </span>
            </div>
            <div className="acc-tip acc-tip-demo" role="presentation">
              <b>Content mode</b>: how many rules are written as files. <b>full</b>, <b>hybrid</b> or <b>mcp-only</b>.
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="h-dlg">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="h-dlg" className="text-[15px] font-semibold">
            Confirmation dialogs
          </h2>
          <div className="flex gap-2">
            <Confirm
              k="restore"
              trigger={
                <Button type="button" variant="secondary">
                  Open: Restore
                </Button>
              }
            />
            <Confirm
              k="syncAll"
              trigger={
                <Button type="button" variant="secondary">
                  Open: Sync all
                </Button>
              }
            />
            <Confirm
              k="disableTarget"
              trigger={
                <Button type="button" variant="secondary">
                  Open: Disable target
                </Button>
              }
            />
          </div>
        </div>
        <p className="mb-3 text-[13px] text-muted-foreground">
          Every write action asks first, shows what will happen, and shows the equivalent <span className="mono">acc</span> command. The buttons above open the
          live dialogs; the static copies are below.
        </p>
        <div className="grid gap-4 lg:grid-cols-3" id="dlgs">
          {(['restore', 'syncAll', 'disableTarget'] as const).map((k) => (
            <div key={k} className="rounded-xl border bg-popover text-popover-foreground shadow-md [&>div]:w-full">
              <ConfirmBody k={k} />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
