import { AppLink } from '@/components/common/AppLink';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion, Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { Confirm, ConfirmBody } from '@/components/common/Confirm';
import { EmptyState } from '@/components/common/EmptyState';
import { HintLine } from '@/hooks/useT';
import { Icon } from '@/components/common/Icon';
import { Skel } from '@/components/common/PageFallback';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { SYSTEM_DICT } from '@/features/states/lib/states-dict';

const neutral = 'bg-muted text-muted-foreground';
const ok = 'bg-synced/15 text-synced';
const bad = 'bg-error/15 text-error';

const M = ({ children }: { children: ReactNode }) => <span className="mono">{children}</span>;

/** Columns of the loading table: headers only, the rows are DataTable's skeleton. */
const SKELETON_COLUMNS: DataTableColumnDef<never>[] = [
  { id: 'status', header: 'Status', cell: () => null, enableSorting: false, meta: { className: 'w-28' } },
  { id: 'workspace', header: 'Workspace', cell: () => null, enableSorting: false },
  { id: 'rules', header: 'Rules', cell: () => null, enableSorting: false, meta: { className: 'w-20' } },
  { id: 'sync', header: 'Last sync', cell: () => null, enableSorting: false, meta: { className: 'w-28' } },
];

export function StatesView() {
  return (
    <div data-page="states" className="mx-auto max-w-[1200px] space-y-8">
      <SectionMotion index={0}>
        <h1 className="text-xl font-semibold">UI states gallery</h1>
        <p className="text-[13px] text-muted-foreground">
          Design reference for the states every screen can end up in. Each state has an icon, one sentence, and a CLI hint or one action. Not a real page in the
          app.
        </p>
      </SectionMotion>

      <SectionMotion as="section" index={1} aria-labelledby="h-empty">
        <h2 id="h-empty" className="mb-3 text-[15px] font-semibold">
          Empty states
        </h2>
        <Stagger className="grid gap-4 md:grid-cols-2" id="empty">
          <StaggerItem className="grid">
            <EmptyState
              icon="folder"
              tone={neutral}
              title="No workspaces yet"
              text="Add the first repo that should receive rules. ACC detects its stack and picks a profile."
              action={
                <Button variant="default" render={<AppLink href="/settings/onboarding" />} nativeButton={false}>
                  Start onboarding
                </Button>
              }
            />
          </StaggerItem>
          <StaggerItem className="grid">
            <EmptyState
              icon="check"
              tone={ok}
              title="No drift, all 5 workspaces synced"
              text={<R>Every generated file matches rules@1.3.0 on my-mac. Checked 2 minutes ago.</R>}
              cli="acc sync --all --dry-run"
              action={
                <Button type="button" variant="secondary">
                  <Icon n="refresh" />
                  Check again
                </Button>
              }
            />
          </StaggerItem>
          <StaggerItem className="grid">
            <EmptyState
              icon="activity"
              tone={neutral}
              title="No events yet"
              text="Events appear after the first sync, hook run or MCP call. Telemetry stores metadata only."
              cli="acc sync --all"
              action={
                <Button variant="secondary" render={<AppLink href="/settings" />} nativeButton={false}>
                  Telemetry settings
                </Button>
              }
            />
          </StaggerItem>
          <StaggerItem className="grid">
            <EmptyState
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
                <Button variant="secondary" render={<AppLink href="/library/mcp" />} nativeButton={false}>
                  Open MCP &amp; Hooks
                </Button>
              }
            />
          </StaggerItem>
        </Stagger>
      </SectionMotion>

      <SectionMotion as="section" index={2} aria-labelledby="h-err">
        <h2 id="h-err" className="mb-3 text-[15px] font-semibold">
          Error states
        </h2>
        <Stagger className="grid gap-4 md:grid-cols-2" id="err">
          <StaggerItem className="grid">
            <EmptyState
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
          </StaggerItem>
          <StaggerItem className="grid">
            <EmptyState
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
                <Button variant="secondary" render={<AppLink href="/settings" />} nativeButton={false}>
                  Open Settings
                </Button>
              }
            />
          </StaggerItem>
          <StaggerItem className="grid">
            <EmptyState
              icon="alert"
              tone={bad}
              title="Adapter failed to render"
              text={
                <>
                  Kiro could not render <M>framework/nextjs-app-router</M>: invalid <M>globs</M> in frontmatter (line 4). No files were written for this
                  adapter; others are unaffected.
                </>
              }
              cli="acc lint framework/nextjs-app-router"
              action={
                <>
                  <Button variant="secondary" render={<AppLink href="/library/rules" />} nativeButton={false}>
                    View rule
                  </Button>
                  <Button type="button" variant="secondary">
                    Copy error
                  </Button>
                </>
              }
            />
          </StaggerItem>
          <StaggerItem className="grid">
            <EmptyState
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
                  <Button variant="secondary" render={<AppLink href="/library/mcp" />} nativeButton={false}>
                    Open MCP &amp; Hooks
                  </Button>
                  <Button type="button" variant="secondary">
                    <Icon n="refresh" />
                    Recheck
                  </Button>
                </>
              }
            />
          </StaggerItem>
        </Stagger>
      </SectionMotion>

      <SectionMotion as="section" index={3} aria-labelledby="h-load">
        <h2 id="h-load" className="mb-3 text-[15px] font-semibold">
          Loading
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card size="flat" className="overflow-hidden">
            <div className="relative h-0.5 overflow-hidden bg-muted">
              <i className="absolute inset-y-0 left-0 w-1/3 animate-pulse rounded-none bg-primary" />
            </div>
            <div className="border-b px-4 py-3">
              <Skel className="h-4 w-40" />
            </div>
            {/* DataTable owns its <tbody>, so the `skrows` id moved to the box around the table. */}
            <div id="skrows">
              <DataTable
                columns={SKELETON_COLUMNS}
                data={[]}
                loading
                loadingRows={5}
                layout="auto"
                density="compact"
                aria-busy
                aria-label="Loading workspaces"
              />
            </div>
            <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
              Table skeleton: rows match final column widths. A 2 px top bar shows background refetch while old data stays visible.
            </p>
          </Card>
          <div className="space-y-4">
            <Stagger className="grid grid-cols-2 gap-4">
              {[0, 1].map((i) => (
                <StaggerItem key={i} className="grid">
                  <Card size="flat" className="space-y-2 p-4">
                    <Skel className="h-3 w-24" />
                    <Skel className="h-7 w-16" />
                    <Skel className="h-3 w-32" />
                  </Card>
                </StaggerItem>
              ))}
            </Stagger>
            <Card size="flat" className="flex items-center gap-3 p-4">
              <Icon n="loader" className="animate-spin text-running" />
              <div className="flex-1">
                <p className="text-[13px] font-medium">
                  Syncing{' '}
                  <span className="mono">
                    <R>admin-portal</R>
                  </span>
                  …
                </p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                  <i className="block h-full w-2/3 rounded-full bg-running" />
                </div>
              </div>
              <span className="mono text-xs text-muted-foreground tabular-nums">16 / 24 files</span>
            </Card>
            <p className="text-xs text-muted-foreground">
              Under <span className="mono">prefers-reduced-motion</span> the pulse stops and the spinner becomes a static icon with a pulsing dot.
            </p>
          </div>
        </div>
      </SectionMotion>

      <SectionMotion as="section" index={4} aria-labelledby="h-tip">
        <h2 id="h-tip" className="text-[15px] font-semibold">
          Tooltips &amp; hints
        </h2>
        <HintLine t={SYSTEM_DICT['hint.st.tip']} className="mb-3 text-xs text-muted-foreground" />
        <Stagger className="grid gap-4 md:grid-cols-3">
          <StaggerItem className="grid">
            <Card size="flat" className="space-y-3 p-4">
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
            </Card>
          </StaggerItem>
          <StaggerItem className="grid">
            <Card size="flat" className="space-y-3 p-4">
              <p className="lbl">Hover state (static copy)</p>
              <div className="flex items-center gap-1 text-[13px]">
                Delivery{' '}
                <span className="inline-grid size-[18px] place-items-center rounded-full text-foreground [&_svg]:size-3.5">
                  <Icon n="info" />
                </span>
              </div>
              <div className="max-w-xs rounded-md border bg-popover px-3 py-2 text-[12px] text-popover-foreground shadow-md" role="presentation">
                <b>Delivery</b>: how generated files live in the repo. <b>local</b>: kept out of git through <code>.git/info/exclude</code>. <b>committed</b>:
                generated files are committed.
              </div>
            </Card>
          </StaggerItem>
          <StaggerItem className="grid">
            <Card size="flat" className="space-y-3 p-4">
              <p className="lbl">Keyboard focus state (static copy)</p>
              <div className="flex items-center gap-1 text-[13px]">
                Content mode{' '}
                <span className="inline-grid size-[18px] place-items-center rounded-full text-foreground outline-2 outline-offset-2 outline-ring [&_svg]:size-3.5">
                  <Icon n="info" />
                </span>
              </div>
              <div className="max-w-xs rounded-md border bg-popover px-3 py-2 text-[12px] text-popover-foreground shadow-md" role="presentation">
                <b>Content mode</b>: how many rules are written as files. <b>full</b>, <b>hybrid</b> or <b>mcp-only</b>.
              </div>
            </Card>
          </StaggerItem>
        </Stagger>
      </SectionMotion>

      <SectionMotion as="section" index={5} aria-labelledby="h-dlg">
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
        <Stagger className="grid gap-4 lg:grid-cols-3" id="dlgs">
          {(['restore', 'syncAll', 'disableTarget'] as const).map((k) => (
            <StaggerItem key={k} className="rounded-xl border bg-popover text-popover-foreground shadow-md [&>div]:w-full">
              <ConfirmBody k={k} />
            </StaggerItem>
          ))}
        </Stagger>
      </SectionMotion>
    </div>
  );
}
