# ACC Design System

Version 0.3 (v3: owner decisions applied, 11 new screens, theme/i18n/redact), 2026-11-25. Scope: `@acc/web` (Next.js App Router, Tailwind v4, shadcn/ui, Animate UI). Source spec: `docs/spec-phase0.md` v0.5 (§14, §13, §9.3). The repo folder formerly named `content/` is now `registry/`.

Tokens live in `design/tokens.css`. Mockups in `design/mockups/` consume them.

---

## 1. Principles

1. **State first.** The question the UI answers most often is "is everything in sync, and if not, where?" Every list row, card and header shows a status before it shows anything else.
2. **Dense, calm, scannable.** This is a tool for a senior developer on a laptop. Default to compact rows (32 to 36 px), monospace for paths/hashes, and no decorative imagery.
3. **Follow the OS, both themes first-class.** The theme defaults to System (`prefers-color-scheme`) with a manual Light / Dark / System toggle. Both themes are fully supported and must pass the same contrast checks. Never ship a color that exists only in one theme.
4. **Never color alone.** Each status has a color, an icon shape and a text label (§5). Works for color-blind users and in screenshots.
5. **Source of truth is visible.** Always show where something comes from: `registry/rules/...` path, `rules@1.3.0`, scope (workspace or user), layer. Hashes are short (7 chars) with a copy affordance.
6. **Read by default, write deliberately.** Phase 1 is mostly read-only. Writes follow the spec (sync, restore, enable/disable adapters, add/remove adapter). Every write shows a confirmation with what will happen and the exact CLI equivalent (`acc sync example-repo --dry-run`). Authoring rules, skills, prompts and agents in the UI is a later phase and shown as a disabled "Coming later" control (§15).
7. **Motion explains change.** Animation is used to show that something changed (a status flipped, a row arrived, a panel opened), never as decoration. Everything honors `prefers-reduced-motion`.
8. **CLI parity.** Each destructive or sync action displays its `acc ...` command so the user can copy it. The dashboard does not hide the CLI.

## 2. Color

Defined in `tokens.css` as OKLCH. Names match shadcn so `npx shadcn add` components work unmodified.

### 2.1 Core palette (shadcn variables)

Hex values are the sRGB equivalents of the OKLCH tokens (see `tokens.css`, which is the source of truth).

| Token | Dark (default) | Light | Use |
|---|---|---|---|
| `background` | `oklch(.129 .042 265)` `#020617` | `oklch(.984 .003 248)` `#f8fafc` | App canvas |
| `card` | `oklch(.208 .042 266)` `#0f172a` | `oklch(1 0 0)` `#ffffff` | Panels, cards, table container |
| `popover` | `oklch(.279 .041 260)` `#1e293b` | white | Menus, tooltips, command palette |
| `foreground` | `oklch(.968 .007 248)` `#f1f5f9` | `oklch(.208 .042 266)` `#0f172a` | Body text |
| `muted` | `oklch(.279 .041 260)` `#1e293b` | `oklch(.968 .007 248)` `#f1f5f9` | Table header, code block, hover rows |
| `muted-foreground` | `oklch(.704 .04 257)` `#94a3b8` | `oklch(.446 .043 257)` `#475569` | Secondary text, labels |
| `primary` | `oklch(.707 .165 255)` `#60a5fa` | `oklch(.379 .146 265)` `#1e3a8a` | Primary action, selected nav, focus ring |
| `accent` | `oklch(.30 .08 262)` `≈#1c2f5f` | `oklch(.932 .032 256)` `#dbeafe` | Hover/selected row background |
| `border` | `oklch(.279 .041 260)` `#1e293b` | `oklch(.929 .013 255)` `#e2e8f0` | Hairlines. Prefer border over shadow in dark |
| `ring` | primary 60% | primary 55% | 2 px focus ring, 2 px offset |
| `sidebar` | `oklch(.208 .042 266)` `#0f172a` | `oklch(.968 .007 248)` `#f1f5f9` | Nav rail |

All neutrals sit at hue 248 to 266 (cool blue-gray). Primary is the *only* non-semantic chromatic color besides the single cyan/teal accent (§2.5); everything else colored means status.

### 2.2 Status colors

`synced`, `drift`, `error`, `disabled`, `running` (+ `diff-add`, `diff-del`). Each is one variable, used as text/icon color. Backgrounds and borders derive from the same variable with alpha: `bg-synced/12 border-synced/30 text-synced`. See §5.

| Status | Dark | Light |
|---|---|---|
| `synced` / `diff-add` | `#34d399` `oklch(.765 .177 163)` | `#047857` `oklch(.508 .118 166)` |
| `running` (cyan) | `#22d3ee` `oklch(.789 .154 212)` | `#0e7490` `oklch(.52 .105 223)` |
| `drift` (magenta, not amber) | `#e879f9` `oklch(.74 .238 322)` | `#a21caf` `oklch(.518 .253 324)` |
| `error` / `destructive` / `diff-del` | `#f87171` `oklch(.704 .191 22)` | `#b91c1c` `oklch(.505 .213 27.5)` |
| `disabled` | `#94a3b8` `oklch(.704 .04 257)` | `≈#5b6b82` `oklch(.5 .04 257)` |

### 2.3 Charts
`chart-1..5` ordered so adjacent series differ in hue and lightness: navy/blue, cyan, emerald, silver-gray, fuchsia. No yellow, orange or brown. Per-adapter series use a fixed mapping (Cursor chart-1, Kiro chart-2, Claude Code chart-5, Codex chart-4, AGENTS.md chart-3) so a color means the same adapter on every screen. Custom adapters take the next free slot, then fall back to patterns (dash styles) rather than new hues.

### 2.4 Contrast rules
- Body text on `background`/`card`: at least 7:1 (dark `foreground` on `card` is about 16:1, light about 17:1).
- `muted-foreground` on `card`: at least 4.5:1 (dark `#94a3b8` on `#0f172a` about 6.9:1; light `#475569` on white about 7.6:1). Do not use it for essential info below 12 px.
- Status text on its own 12% tint: at least 4.5:1. Light-theme status colors are darker (L ≈ 0.50 to 0.52) than their dark counterparts (L ≈ 0.70 to 0.79).
- UI components (focus ring, switch track, input border) at least 3:1 against the surface. Large text at least 3:1.
- Values above are estimates from the Tailwind slate/blue/cyan/emerald/fuchsia/red anchors. Verify with a contrast tool when changing any token; failing tokens block merge.
- **Drift (magenta) check, v3.** Computed with the WCAG relative-luminance formula: light `#a21caf` on its 12% tint over white is about 5.2:1; dark `#e879f9` on its 12% tint over `#0f172a` is about 6.0:1. Both pass AA for text, so the magenta stays.

### 2.5 Palette rationale (Thủy / Kim)

The palette follows the Five Elements:

- **Thủy (Water) = primary.** Deep navy / deep blue (`#1e3a8a` light, `#60a5fa` on dark surfaces). Brand, rings, `sidebar-primary` and `chart-1` all use it. The dark theme uses a near-black navy canvas.
- **Kim (Metal) = neutrals.** White, silver and cool blue-gray (`slate` family) for surfaces, borders and text. Metal generates Water (Kim sinh Thủy), so neutrals support the primary instead of competing with it.
- **Earth tones are avoided.** Earth overcomes Water (Thổ khắc Thủy). No yellow, brown, ochre, beige, tan or khaki anywhere, including charts and the drift status.
- **Cyan/teal = light Water accent.** Used sparingly: the `running` status, focus highlights, and `chart-2`. Never as a second brand color.
- **Status colors stay functional.** Each status keeps its own hue plus an icon and a text label (§5): synced = cool green, running = cyan, error = red, disabled = cool gray. The classic amber "warning" would read as ochre, so `drift` uses a magenta (fuchsia) tone that is clearly separate from red and green. Diff add/del stay green/red.

| Role | Dark | Light |
|---|---|---|
| background | `#020617` | `#f8fafc` |
| card / sidebar | `#0f172a` | `#ffffff` / `#f1f5f9` |
| foreground | `#f1f5f9` | `#0f172a` |
| muted-foreground | `#94a3b8` | `#475569` |
| border | `#1e293b` | `#e2e8f0` |
| primary | `#60a5fa` | `#1e3a8a` |
| primary-foreground | `#020617` | `#f8fafc` |
| accent (selected row) | `≈#1c2f5f` | `#dbeafe` |
| running (cyan) | `#22d3ee` | `#0e7490` |
| synced | `#34d399` | `#047857` |
| drift | `#e879f9` | `#a21caf` |
| error | `#f87171` | `#b91c1c` |

## 3. Typography

Fonts: **Geist Sans** (UI) and **Geist Mono** (paths, hashes, code, diff, CLI), via `next/font/google` or `geist` package; fallback to system stacks. Use `font-feature-settings: "cv11","ss01"` for Geist; enable `tabular-nums` on every numeric column and counter.

| Role | Size / line-height | Weight | Tailwind | Use |
|---|---|---|---|---|
| Display | 30 / 36 | 600, tracking -0.02em | `text-3xl font-semibold tracking-tight` | Rare. Empty-state headline |
| Page title | 20 / 28 | 600 | `text-xl font-semibold` | One per page |
| Section title | 15 / 22 | 600 | `text-[15px] font-semibold` | Card headers |
| Body | 14 / 20 | 400 | `text-sm` | Default |
| Body dense | 13 / 18 | 400 | `text-[13px]` | Table cells |
| Caption / label | 12 / 16 | 500 | `text-xs font-medium` | Field labels, chips, meta |
| Micro | 11 / 16 | 500, uppercase tracking .06em | `text-2xs uppercase tracking-wider` | Group headings only. Never for essential data |
| Mono | 12.5 / 18 | 400 | `font-mono text-[12.5px]` | Paths, hashes, versions, code |

Rules: max line length 72ch in rule previews; no all-caps except Micro; paths truncate in the **middle** (`registry/rules/…/nextjs-app-router.md`) with the full value in a tooltip; code never wraps in tables, only in the detail preview.

## 4. Spacing, radius, elevation, layout

- **Spacing**: Tailwind 4 px scale; use 4, 8, 12, 16, 24, 32. Card padding 16 (dense) or 20. Page padding 24. Gap between cards 16.
- **Row heights**: dense table 32, default 40, relaxed 48. Default is dense for lists of rules/files/events.
- **Radius**: `--radius` 8 px. `sm` 4 (chips in tables, kbd), `md` 6 (inputs, buttons), `lg` 8 (cards), `xl` 12 (dialogs, sheets). Pills (`rounded-full`) only for status chips and avatars.
- **Elevation**: dark mode relies on borders and a 1 px inner highlight (`--shadow-md` includes a white 4% ring); light mode uses soft shadow. Levels: 0 canvas, 1 card (`border` only), 2 popover/menu (`shadow-md`), 3 dialog/sheet (`shadow-lg` + overlay `black/50`).
- **Layout**: fixed sidebar 232 px (collapsible to 56 px icon rail), top bar 52 px, content max-width 1440 px, master-detail uses 360 to 420 px list + fluid detail. Breakpoints: below 1024 px the sidebar becomes a `Sheet` and master-detail becomes a stacked route.
- **Grid**: 12 columns on the dashboard; KPI strip is 4 equal cards.

## 5. Status semantics

One vocabulary across CLI, DB (`generated_files.status`, `drift_events`), and UI.

| Status | Meaning | Color token | Icon (lucide) | Label | Motion |
|---|---|---|---|---|---|
| **synced** | Hash on disk equals expected hash for the current `rulesVersion` | `synced` (green) | `circle-check` | Synced | None. On transition into synced: 1 check draw, 300 ms |
| **drift** | File exists but hash differs (hand edit) or ACC version is behind | `drift` (magenta) | `git-compare` or `triangle-alert` | Drift | Static. New drift: row highlight fade 1.2 s |
| **error** | Sync failed, adapter threw, lint error, MCP unreachable, tracked-file conflict | `error` (red) | `circle-x` | Error | Static |
| **disabled** | Target/adapter/server turned off, or `tracked-skipped` (ACC deliberately does not touch it) | `disabled` (gray) | `circle-minus` (dashed outline) | Disabled / Skipped | None. Row text at `muted-foreground`, never reduced below 4.5:1 |
| **running** | Sync/hook/session currently in progress | `running` (cyan) | `loader-circle` | Syncing / Running | Spin 1 s linear (replaced with pulsing dot under reduced motion) |

Additional states that reuse the above: `foreign` (Spec Kit managed, shown as disabled with "Spec Kit" source tag), `locked` (lock icon, not a status), `stale` (synced but `rulesVersion` behind latest: drift color, label "Behind 1.3.0").

Workflow steps (`workflow.html`) map onto the same vocabulary: done = synced, running = running, failed = error, waiting = disabled color with a `clock` icon and label "Waiting", skipped = disabled with the dashed `circle-minus` icon and label "Skipped".

Status appears in three sizes: **dot** (8 px, in dense lists and tab badges, always paired with an `aria-label`), **chip** (icon + label, in tables and headers), **banner** (full-width alert with an action, e.g. "3 files drifted on my-machine-01 · Re-sync").

Severity order for sorting and aggregation: error > drift > running > disabled > synced.

## 6. Motion (Animate UI)

Animate UI (`@animate-ui/*`, built on `motion`) provides animated versions of shadcn primitives. **Add only the components a screen actually uses, one component at a time** (§8.4 lists them per screen). Do not run a bulk "add all" and do not install the whole library; each unused component is bundle size and review surface. Wrap the app in `AnimateUIProvider` only if a component needs it. **Verify exact component names against the installed registry at implementation time**; the list below is the intent, grouped by Animate UI's categories.

### 6.1 Rules
- Duration tokens: `fast` 120 ms (hover, press, tooltip), `base` 200 ms (menu, tab, accordion, toast), `slow` 320 ms (sheet, dialog, page-level reveal). Nothing above 400 ms except looping indicators.
- Easing: `ease-out` expo-like `cubic-bezier(.16,1,.3,1)` for entering; `ease-in-out` for state moves. Springs only for the sliding highlight (stiffness ~300, damping ~30), no bounce.
- Animate **opacity and transform** only. Do not animate height of large tables or anything with more than ~50 children; use `layout` animation only on small lists (events feed).
- Never animate on every data refresh. Animate on *change* (a status flipped, a new row), not on re-render.
- No auto-playing decorative background effects. Particles/Fireworks/Gradient backgrounds from Animate UI are **not used**.
- **Reduced motion**: global CSS in `tokens.css` plus `useReducedMotion()` in motion components: transitions become instant opacity changes, spinners become a static icon with a pulsing dot, counters jump to value, sliding highlight snaps.
- Motion is never the only carrier of information (a flipped status still changes icon and label).

### 6.2 Where each effect is used

| Animate UI piece | Where | Behavior | Duration |
|---|---|---|---|
| **Sidebar / Tabs highlight** (sliding highlight, motion-highlight effect) | Sidebar nav active item, Tabs (Rules/Skills/Prompts, All repos/Drift), segmented toggles | Active pill slides between items | spring ~200 ms |
| **Hover highlight** (Highlight effect) | Rows in AdapterCard grid and command palette list | Background follows pointer | 120 ms |
| **Accordion** | Rule frontmatter groups, diff hunks, event metadata, FAQ-style "Why drift?" | Height + chevron rotate | 200 ms |
| **Collapsible** | Tree nodes in rules library, workspace lists | Same | 200 ms |
| **Dialog / Alert Dialog / Sheet** | Add adapter, confirm remove/force sync, detail drawers on small screens | Fade + 8 px translate/scale 0.98 to 1 (Dialog), slide from right (Sheet) | 200 / 320 ms |
| **Popover / Dropdown Menu / Tooltip** | Row actions, filters, path tooltips, machine menu | Fade + 4 px offset | 120 ms |
| **Switch / Checkbox / Radio** | Enable adapter, MCP server toggle, filter | Thumb slide / check draw | 150 ms |
| **Toast (sonner)** | Sync finished, copy done | Slide in from bottom-right | 200 ms |
| **Animated icons** (Animate UI Icons: `check`, `copy`, `refresh`, `loader`, `chevron`, `plus`, `trash`, `settings`) | Buttons: copy turns into check on success; refresh icon spins while syncing; chevrons in accordions | Play on hover or on state change only | 300 to 600 ms |
| **Counting number / Sliding number** (Animate UI Text) | KPI cards (adapters up, files managed, drift count) | Counts to new value once when it changes, `tabular-nums` | 600 ms, once |
| **Shimmering text** | "Syncing…" label while a run is `running` | Gradient sweep | loop, only while running |
| **Progress** | Sync run progress, Spec Kit install | Width via transform | 200 ms |
| **Skeleton** (shadcn) | Initial table/card load | Static pulse (CSS) | 1.6 s loop |
| **List item enter** (motion `AnimatePresence` + `layout`) | EventStream new events, SyncTimeline new run | New item slides down 8 px + fades in; others shift | 200 ms |

### 6.3 Special moments
- **Sync completes**: the DriftBadge cross-fades from `running` to `synced` (icon swap + counter update). No confetti.
- **New drift detected** (live via SSE or poll): the row's background flashes `drift/15` and fades over 1.2 s; the sidebar "Workspaces" item gets a count badge (open drift) that uses the Counting number effect.
- **Page transitions**: none. Navigation is instant; content areas fade in 120 ms at most.

## 7. Iconography

- **Library**: `lucide-react` only. 16 px in tables/buttons/chips, 18 px in nav, 20 px in card headers, 24 px in empty states. Stroke 1.75 (default 2 is too heavy at 16 px). Icons inherit `currentColor`.
- **Decorative vs meaningful**: icons beside text are `aria-hidden`; icon-only buttons need `aria-label` and a tooltip.
- **Adapters** use a 20 px monogram tile (letter on tinted square with the adapter's chart color), not brand logos (licensing, dark/light variants). Allow a custom adapter to supply an SVG.
- **Mapping**:

| Concept | Lucide icon |
|---|---|
| Overview | `layout-dashboard` |
| Rules & Skills | `book-open-text` (rules), `wand-sparkles` (skills), `terminal` (prompts) |
| Targets / adapters | `plug-zap` |
| Repos | `folder-git-2`; Machines `laptop` / `monitor` |
| Drift | `git-compare` |
| MCP | `server`, hooks `webhook` |
| Activity | `activity` |
| Sync | `refresh-cw` |
| Locked | `lock`; Critical `shield-alert`; Scope user `user`; workspace `folder` |
| Activation modes | always `infinity`, glob `asterisk`, auto `sparkles`, manual `hand` |
| Copy / external | `copy`, `external-link` |
| Search / command | `search`, `command` |

## 8. Core component inventory

### 8.1 shadcn/ui (add one by one with the CLI, restyled by tokens only)
Only these are needed by the 20 screens (see §8.4 for which screen uses which): Button, Badge, Card, Input, Textarea, Select, Checkbox, Switch, RadioGroup, ToggleGroup, Tabs, Table (+ TanStack Table v8 for sorting/filter/virtualization), Dialog, AlertDialog, Sheet, Popover, DropdownMenu, Tooltip, Command (palette, ⌘K, and the add-rule picker), Accordion, Collapsible, ScrollArea, Separator, Skeleton, Sonner (toast), Sidebar, Breadcrumb, Resizable (master/detail splitter), Progress, Alert, Form (react-hook-form + zod, reuses `@acc/core` schemas), Kbd. Dropped from the v1 list because no screen uses them: ContextMenu, HoverCard, standalone Combobox, single Toggle.

### 8.2 Animate UI replacements/additions
Use Animate UI versions (same API) for: Tabs, Accordion, Dialog / AlertDialog, Switch, Checkbox, Tooltip, Sidebar. Add: Highlight (sliding/hover), Counting Number (Overview KPIs, Spec Kit, Versions), Shimmering Text (agent console only), and the animated Icons actually used (copy, refresh, loader, chevron). Do **not** use Animate UI backgrounds, particles or buttons with decorative effects. Sheet, Popover, DropdownMenu and Sonner stay plain shadcn unless a screen proves it needs the motion.

### 8.3 Custom ACC components (compose the above, live in `apps/web` then `@acc/ui`)

| Component | Purpose | Anatomy and props |
|---|---|---|
| **StatusChip / StatusDot** | Single implementation of §5 | `status`, `size: dot|chip`, `label?`, `count?`. Renders icon + text, sets `role="status"` only when live |
| **DriftBadge** | Count of drifted files for a repo/machine/target, links to Drift view | `count`, `since?`, `severity`. Shows `synced` when 0 |
| **AdapterCard** | One target adapter | Monogram tile, name, id, version, source (`builtin`/`file`/`npm`), capability pills (rules, skills, agents, mcp, hooks), Spec Kit key, Switch enabled, workspace count, StatusChip, overflow menu (Configure, Preview render, Remove). Disabled: dimmed, dashed border |
| **RuleCard / RuleRow** | One rule/skill in the library | Title, `id` mono, ActivationBadge (always/glob/auto/manual), tags, LockedBadge, CriticalBadge, scope, layer, version `since`, target coverage dots (one per adapter, filled if rendered) |
| **ActivationBadge** | Rule mode | Icon + word. Four fixed variants (§7 icons) in neutral/primary tint, not status colors |
| **LockedBadge / CriticalBadge** | `locked: true`, `critical: true` | Lock icon chip with tooltip "Cannot be overridden by lower layers"; critical = written to file even in hybrid mode |
| **FrontmatterPanel** | Parsed YAML frontmatter, key/value grid with validity marks (zod errors inline) | Collapsible; raw/parsed toggle |
| **MarkdownPreview** | Rendered body + per-target render switcher | Tabs per enabled adapter showing the *rendered output file* (`.mdc`, steering `.md`, `.claude/rules`…) with path header |
| **FileDiff** | Drift diff (expected vs actual). ACC wrapper around `react-diff-view` (§8.6) | Unified and split modes, line numbers, +/- gutter with icon (not color only), collapse unchanged hunks, copy hash, buttons "Restore from source" (confirmation + CliHint) and "Contribute as PR" (disabled, "soon" badge) |
| **SyncTimeline** | Vertical timeline of `sync_runs` | Each node: status icon, workspace, machine, `rules@version`, mode (files/hybrid), duration, file counts (written/skipped/drift); expandable to `generated_files` |
| **EventStream** | Live-ish feed of `agent_events` / `drift_events` / `mcp_calls` | Virtualized, newest first, pause button, filter chips, relative + absolute time, metadata only (never content), newest items animate in |
| **WorkspaceMatrix** | Target × Workspace grid | Cells show StatusDot; click opens popover with files and last sync; sticky first column/row |
| **McpServerRow** | MCP server config line | Name, transport (`stdio`/`http`), command or URL, env refs as `${env:NAME}` pills, profile tags, per-adapter delivery dots, Switch, lint badge if secret literal detected |
| **HookRow** | Hook config line | Event (canonical + native per adapter), command (Node script), `exit 0` policy badge, trust state (Codex "needs /hooks approval"), enabled |
| **VersionPill** | `rules@1.3.0` with "behind/ahead" | Mono, copyable |
| **PathText** | Middle-truncated mono path with copy and tooltip | |
| **CliHint** | Shows `acc ...` command for the current action with copy | Mono block, one-line |
| **KpiCard** | Number + label + delta + sparkline | Uses Counting number; sparkline is a 60×20 SVG, no axes |
| **EmptyState** | Icon, one sentence, one CLI hint or action | |
| **ConfirmDialog** | Every write action (§15) | AlertDialog with title, what will change, `CliHint`, Cancel and one action button (destructive variant for restore and remove). Focus returns to the trigger |
| **ComingLater** | Disabled future control (§15) | Disabled button with a `Coming later` / `soon` tag and a tooltip that says what to do today (usually "edit the file in `registry/`") |
| **RedactedText** | Any workspace, repo or machine name (§14) | Renders the real text, or `repo-•••` / `machine-•••` when the `redact` flag is on |
| **CommandPalette** | ⌘K | Command + Dialog; groups Pages, Rules, Skills, Prompts, Agents, Workspaces; arrow keys, Enter, Esc |
| **Stepper** | Onboarding | Vertical list of steps with done / current / upcoming state, each step reachable by click |
| **Sparkline / BarChart** | Hand-drawn SVG charts (§8.5) | Plain SVG, `role="img"` + `aria-label`, "View as table" fallback |

### 8.4 Component inventory per screen
Install only what a row lists. "Shell" components are shared by every screen. Animate UI versions are marked (A).

| Screen | shadcn components | Animate UI | ACC components |
|---|---|---|---|
| **Shell** (all) | Sidebar, Sheet (sidebar below 1024 px), Breadcrumb, Button, Tooltip, DropdownMenu (machine list), ToggleGroup (theme, language), Command + Dialog (palette), Kbd, Sonner, Separator, AlertDialog (confirmations) | Sidebar (A), Tooltip (A), AlertDialog (A), Highlight | CommandPalette, ConfirmDialog, RedactedText, CliHint |
| Overview | Card, Badge, Alert, Table, Button | Counting Number | KpiCard, StatusChip, DriftBadge, AdapterCard (compact), EventStream |
| Library | Tabs, Input, Select, ScrollArea, Badge, Resizable, Accordion, Button | Tabs (A), Accordion (A) | RuleRow, ActivationBadge, LockedBadge, CriticalBadge, FrontmatterPanel, MarkdownPreview, ComingLater |
| Rule detail | Card, Table, Tabs, Badge, Tooltip, Button | Tabs (A) | FrontmatterPanel, MarkdownPreview, VersionPill, PathText, ComingLater |
| Skill detail | Card, Table, Badge, Collapsible, Tooltip | none | PathText, Sparkline, ComingLater |
| Prompts | Input, ScrollArea, Table, Badge, Button, Tooltip | none | PathText, ComingLater |
| Agents | Table, Badge, Card, Button | none | StatusChip, ComingLater |
| Targets | Card, Switch, Dialog, AlertDialog, Table, Checkbox, RadioGroup, Input, Form, Badge | Switch (A), Dialog (A), AlertDialog (A), Checkbox (A) | AdapterCard, WorkspaceMatrix, CliHint |
| Workspaces | Tabs, Table, Badge, Button, AlertDialog | Tabs (A) | StatusChip, DriftBadge |
| Drift | Table or ScrollArea list, ToggleGroup (unified/split), Button, AlertDialog, Tooltip | none | FileDiff, CliHint, ComingLater |
| Repo detail | Card, Table, Switch, AlertDialog, Badge, Accordion | Switch (A), Accordion (A) | SyncTimeline, McpServerRow, HookRow, FileDiff (compact), VersionPill |
| Machines | Card, Table, Badge, Alert | none | StatusChip, DriftBadge |
| Versions | Card, Table, Progress, Badge | Counting Number | VersionPill, StatusChip, ComingLater |
| Spec Kit | Card, Table, Progress, Badge, AlertDialog | Counting Number | StatusChip, CliHint |
| Workflow | Card, Table, Badge, Select, Input, ToggleGroup, Progress | Highlight | StatusChip, SyncTimeline-style pipeline |
| Agent console (later) | Select, Textarea, Popover, Command, ScrollArea, ToggleGroup, AlertDialog, Button | Shimmering Text, animated Icons | CliHint, StatusChip |
| MCP & Hooks | Table, Switch, Badge, Alert, Tooltip | Switch (A) | McpServerRow, HookRow, ComingLater |
| Activity | Card, Table, ToggleGroup, Select, Tabs, Tooltip | Tabs (A) | EventStream, BarChart, Sparkline |
| Settings | Card, ToggleGroup, Switch, Input (disabled), Tooltip | Switch (A) | PathText, CliHint, RedactedText |
| Onboarding | Card, Button, RadioGroup, Checkbox, Input, Select, Table, Badge, Form | Checkbox (A) | Stepper, CliHint, StatusChip |
| Search | Input, Command, Badge, ToggleGroup, Select, Skeleton | none | CommandPalette, EmptyState |
| UI states | Alert, Skeleton, Progress, AlertDialog, Button | none | EmptyState, ConfirmDialog, CliHint |

Union to install: the §8.1 list. Animate UI union: Sidebar, Tooltip, AlertDialog, Dialog, Tabs, Accordion, Switch, Checkbox, Highlight, Counting Number, Shimmering Text, and the animated Icons (copy, refresh, loader, chevron). Anything not in this table is not installed.

### 8.5 Charts: hand-drawn SVG, no chart library
**Decision.** Charts are hand-drawn SVG React components (`Sparkline`, `BarChart`, a stacked variant). No Recharts, no shadcn `chart`, no `d3`. **Why.** The Activity page needs three shapes (sparkline, stacked bars per day, horizontal bars); each is about 40 to 60 lines with plain scale math. A library would add roughly 100 KB or more of JS and its own theming layer on top of our tokens, for features we do not use (zoom, brush, animation). SVG reads `var(--chart-n)` directly, so both themes work with no extra code, and the output is easy to make accessible. **Rules.** Each chart has `role="img"` plus a text `aria-label`, SVG `<title>` per bar for tooltips, a "View as table" toggle, no animation beyond a CSS transform on mount, and series colors from §2.3. **Revisit** only if a screen needs zoom, brushing or more than about 5 chart types. `activity.html` and the sparkline in `skill-detail.html` are drawn this way.

### 8.6 Diff viewer: `react-diff-view`, Monaco on demand for huge files
**Decision.** `FileDiff` stays the ACC wrapper component. Inside it, the default renderer is **`react-diff-view`** (with `diff` / `gitdiff-parser` for hunks and its tokenizer for word-level highlights). **Why.** It renders plain DOM that we style with tokens, supports unified and split views, widgets between hunks (our "Show 120 more lines" control) and per-hunk collapse. Rule and generated files are small (the Codex limit is 32 KiB), so a full editor is wasteful for the common case. **Scaling.** The wrapper renders only changed hunks plus 3 lines of context, expands the rest lazily, and virtualizes the hunk list (TanStack Virtual) above about 2,000 lines. Above about 200 KB, `FileDiff` offers "Open in full editor", which loads **Monaco `DiffEditor` on demand** (`next/dynamic`, `ssr: false`, only after the click). Monaco is never in the initial bundle. **Trade-offs.** Two paths to test; Monaco needs its workers configured and its own theme mapping to our tokens. Measure real bundle sizes at implementation time; the size figures here are approximate.

### 8.7 Screen files and shared mockup code
Mockups share `mockups/shell.js` (sidebar, top bar, theme, language, redact, confirm dialogs, palette, shortcuts) and `mockups/shell.css` (switch, skeleton, dialog, density, redact styles). Page files hold content only. This split mirrors the app: `AppShell` plus route content.

## 9. Data density and table patterns

- **Default table**: sticky header (`muted` background, 12 px medium text), 36 px rows, hover `accent/50`, zebra off, 1 px row dividers (`border`). First column is identity (name + mono id), last column is actions (appear on hover/focus but remain keyboard reachable and visible on touch).
- **Columns order**: Status, Name, Scope/Layer, Version, Targets, Updated, Actions. Numbers right-aligned with `tabular-nums`; text left-aligned; status centered only in matrix cells.
- **Sort/filter**: header click sorts (aria-sort); a single filter bar above the table with search input, facet filters as removable chips (`status:drift mode:glob`), and a saved "Views" dropdown. The filter state lives in the URL search params so views are shareable and the Back button works.
- **Density toggle**: compact (32) / default (40) in a user setting; persisted in localStorage.
- **Virtualization** above 200 rows (TanStack Virtual). Pagination only for server-paged event history; use "Load older" for the event stream.
- **Master-detail** for library: left list (virtualized, grouped by category with sticky group headers), right detail with tabs (Preview, Frontmatter, Rendered output, Usage, History). Selected id is in the URL (`?id=`). Arrow keys move selection, Enter focuses detail.
- **Bulk actions**: checkbox column appears when any row is selected; a floating action bar (bottom center) shows count plus actions (Sync, Disable). Destructive bulk actions use AlertDialog with a typed count.
- **Truncation**: single-line ellipsis with tooltip; never wrap row text. Hash 7 chars; full on hover.
- **Time**: relative ("4 min ago") with absolute in tooltip and `<time datetime>`; the activity timeline groups by day with absolute local time.
- **Empty/zero**: positive zero states ("No drift, all 5 workspaces synced") with synced icon, not blank panels.
- **Loading**: skeleton rows matching final column widths; keep previous data while refetching (TanStack Query `placeholderData`), show a 2 px top progress bar.
- **Diff view**: monospace 12.5 px, 20 px lines, gutter with line numbers, `+`/`-` characters in the gutter (not color only), changed-word highlighting, collapsed context after 3 lines.

## 10. Accessibility

Target: WCAG 2.2 AA.

- Contrast per §2.4. Focus ring: 2 px `ring` color with 2 px offset on every interactive element, never removed. Focus is visible on dark and light.
- Full keyboard use: ⌘K / Ctrl+K command palette; `g o`, `g l`, `g t`, `g w`, `g m`, `g a` navigation chords; `/` focuses search; `j/k` or arrows in lists; Esc closes overlays and returns focus to the trigger. Shortcut list in a `?` dialog. Shortcuts are disabled in inputs.
- Skip link to main content; landmark roles (`nav`, `main`, `header`, `aside`); one `h1` per page.
- Tables use real `<table>` semantics (or `role="grid"` for the matrix with arrow-key navigation). Sortable headers expose `aria-sort`.
- Live updates (EventStream, sync progress) go to an `aria-live="polite"` region, throttled to one announcement per 2 s; a Pause control is provided. Status changes are announced as text ("example-repo: drift detected, 2 files").
- Targets at least 24×24 px (WCAG 2.2 target size), 32 px preferred for icon buttons in dense tables.
- Do not rely on hover; every hover-revealed action is also revealed on focus-within.
- Respect `prefers-reduced-motion` (§6) and `prefers-color-scheme`: with no stored preference the theme follows the OS (System).
- Diff and status never rely on color alone (§5, §9). Charts have a table alternative (toggle "View as table").
- Forms: visible labels, inline errors tied with `aria-describedby`, errors show the zod message and the offending frontmatter key.
- Test plan: axe-core in Playwright for each route in both themes, plus manual keyboard pass and VoiceOver spot check.

## 11. Screen map (maps to mockups)

| Screen | Route | Mockup |
|---|---|---|
| Overview | `/` | `mockups/overview.html` (Vietnamese: `overview.vi.html`) |
| Agent sessions (Phase 1) | `/sessions` | `mockups/sessions.html` |
| Session detail (Phase 1, drill-down) | `/sessions/[id]` | `mockups/session-detail.html` |
| Rules & Skills library | `/library` | `mockups/library.html` |
| Rule detail (v3) | `/library/rules/[id]` | `mockups/rule-detail.html` |
| Skill detail (v3) | `/library/skills/[id]` | `mockups/skill-detail.html` |
| Prompts (v3) | `/prompts` | `mockups/prompts.html` |
| Agents (v3) | `/agents` | `mockups/agents.html` |
| Versions (v3) | `/versions` | `mockups/versions.html` |
| Targets / Adapters | `/targets` | `mockups/targets.html` |
| Workspaces (All repos, Drift tabs) | `/workspaces`, `/workspaces#drift` | `mockups/workspaces-drift.html` |
| Repo detail (v2) | `/workspaces/[id]` | `mockups/repo-detail.html` |
| Machines (v3) | `/machines` | `mockups/machines.html` |
| Spec Kit (v3) | `/speckit` | `mockups/speckit.html` |
| Workflow (Phase 1: Spec Kit stages and sessions, no run button) | `/workflow` | `mockups/workflow.html` |
| Agent console (v2, later phase) | `/console` | `mockups/agent-console.html` |
| MCP & Hooks | `/mcp` | `mockups/mcp-hooks.html` |
| Telemetry / Activity | `/activity` | `mockups/activity.html` |
| Search and palette (v3) | `/search`, overlay | `mockups/search.html` |
| Settings (v3) | `/settings` | `mockups/settings.html` |
| Onboarding (v3) | `/onboarding` | `mockups/onboarding.html` |
| UI states (v3, reference) | none | `mockups/states.html` |

Sidebar groups: **Monitor** (Overview, Agent sessions, Workspaces, Machines, Activity), **Registry** (Rules & Skills, Prompts, Agents, Versions), **Integrations** (Targets, MCP & Hooks, Spec Kit, Workflow, Agent console), **System** (Search, Settings, Onboarding, UI states). Detail pages (repo, rule, skill, session) and Drift (a tab of Workspaces) are not sidebar items; see "Navigation model".

Global top bar: breadcrumb, ⌘K search, "Example data" tag (mockups only), machine menu (read-only list of detected machines, §16), `rules@version` pill, language switcher (EN / VI), redact-names button (eye), theme toggle (Light / Dark / System). Phase 2 telemetry and Team Center views are marked "Phase 2" / "Phase 3" and rendered disabled until data exists.

## 12. Theming and implementation notes (for later)
- `next-themes` with `attribute="class"`, `defaultTheme="system"`, `enableSystem` on, `storageKey="acc-theme"`. A Light / Dark / System toggle sits in the top bar and in Settings. The mockups do the same with a small inline script in `<head>` (`shell.js`) that sets `.dark` from localStorage or `prefers-color-scheme` before first paint, and follows OS changes while the choice is System.
- Add `suppressHydrationWarning` on `<html>`.
- Tokens only through CSS variables; no hard-coded hex in components. Lint rule: ban `#xxxxxx` and `rgb(` in `apps/web`.
- Component variants via `cva`; status styling via a single `statusStyles` map keyed by §5 names.
- Data viz: hand-drawn SVG everywhere (§8.5). No chart library.
- Density preference (`default` 40 px / `compact` 32 px rows) is a `data-density` attribute on `<html>`; table rows read it through CSS, no re-render.

## 13. Internationalization (Vietnamese and English)
- **Library:** `next-intl` (App Router, server and client components). Locales `vi` and `en`.
- **Locale storage:** a cookie (`NEXT_LOCALE`), no URL prefix (`localePrefix: 'never'`), because this is a local single-user app. First visit: `Accept-Language` decides; the language switcher in the top bar and Settings overrides it.
- **Vietnamese first:** `messages/vi.json` is the source file, `messages/en.json` is translated from it and checked by a CI script for missing or extra keys. Keys are structural (`overview.driftBanner.title`), never the sentence itself. Plurals and counts use ICU (`{count, plural, one {# file} other {# file}}`; Vietnamese has one form, English has two).
- **What is not translated:** CLI commands, file paths, ids, rule and skill names, status codes in logs, and a short list of technical words kept in English everywhere (drift, sync, adapter, rule, skill, workspace, hook, MCP). Status chips translate their label ("Đã đồng bộ", "Lỗi") but keep icon and color.
- **Layout:** Vietnamese is about 10 to 20% longer than English. No fixed-width labels; truncate with tooltip. Check that the chosen font ships a Vietnamese subset (Geist: verify; fallback to a system stack with good diacritics) so tone marks never fall back to a mismatched face.
- **Dates and numbers:** `Intl.DateTimeFormat` and `Intl.NumberFormat` with the active locale. Relative time uses `Intl.RelativeTimeFormat`.
- **In the mockups:** `shell.js` holds a small `en`/`vi` dictionary for the sidebar, top bar, confirmation dialogs and palette on every page. `overview.vi.html` is a fully translated page; the language switcher on `overview.html` and `overview.vi.html` links the two. On other pages the switcher stores the choice and re-renders the chrome only; page content stays English until each page is translated.

## 14. Privacy: redact names
- A user toggle hides workspace, repo and machine names, for screenshots and screen sharing. It lives in the top bar (eye button) and in Settings > Privacy, and persists in localStorage (`acc-redact`).
- Implementation in the app: a `redact` class on `<html>` plus a `RedactedText` component that renders `repo-•••` or `machine-•••` (and masks the repo segment inside paths). Titles, breadcrumbs, tables, palette results, the `document.title` and tooltips go through it. Names in data are never altered, only in rendering.
- Mockups: the class toggles on `<html>` and `shell.js` masks matching text nodes (`example-*` and `thien-*-NN`), then restores them when turned off. Attributes such as `title` and input values are not masked in the mockups; the app must mask them.
- Telemetry on/off is a separate switch (Settings > Privacy). Telemetry stores metadata only and never leaves the machine.

## 15. Write actions and disabled states
Phase 1 follows the spec. Where the spec has an action, the UI has the button, a confirmation, and the equivalent CLI command.

| Action | Where | Confirmation | CLI equivalent (example) |
|---|---|---|---|
| Sync repo / Sync all | Overview, Repo detail, Workspaces | AlertDialog, lists what is written | `acc sync <ws>` / `acc sync --all` |
| Restore from source | Overview banner, Drift, Repo detail | AlertDialog (destructive), warns that local edits are overwritten | `acc sync <ws> --force` |
| Enable or disable adapter for a workspace | Repo detail, Targets | Disable asks first; enable does not | `acc target disable <id> --workspace <ws>` |
| Add or remove adapter | Targets | Dialog with `--scaffold` and `--yes` options; remove with `--clean` option | `acc target add <id>` / `acc target remove <id>` |
| Update Spec Kit preset | Spec Kit | AlertDialog | `acc speckit preset update <name>` |

Not available yet, shown disabled with a tag and a tooltip that says what to do today:
- **Edit rule / New rule**, and the same for skills, prompts, agents and MCP servers: `Coming later`. Phase 1 is read-only; edit the file in `registry/`.
- **Contribute as PR** (from a drift diff): `soon`. Only "Restore from source" is available now.
- **New release** (Versions), **MCP HTTP port**, **workflow approvals**: `Coming later` / `Later`.
- **Add machine**: `Not available`. Machines are detected, see §16.

## 16. Machines are detected, not configured
`acc init` records hostname, OS and a machine id. The UI never offers "add machine" or "edit machine". The machine menu in the top bar lists detected machines read-only and links to Machines. Settings > This machine shows the same facts. To add a machine, run `acc init` on it.


## Hints & tooltips (Task 4)

### When to use what

| Need | Pattern | Example |
|---|---|---|
| Explain a term or badge in one or two sentences | **Tooltip** (ⓘ button or `data-tip` on a badge) | "Content mode", a `hybrid` tag, a `Drift 3` chip |
| Say what a whole section is for | **Inline hint**: one muted line under the card title, always visible | "Rules pinned to this repo and how each reaches the agent" |
| Needs more than two sentences, steps or screenshots | **Help link** to docs | "Learn about content modes" |

Never put information the user needs to finish a task only in a tooltip. Tooltips repeat or expand what is already visible.

### Anatomy

- **Trigger.** `<span data-tip="delivery"></span>` renders `<button type="button" class="tip-i" aria-describedby="acc-tip-N">` with an ⓘ icon and an `aria-label` ("More info: Delivery"). On a badge or label, `<span class="chip" data-tip="st_drift">Drift 3</span>` makes the element itself the trigger (gets `tabindex="0"` if it is not natively focusable).
- **Popover.** `<div role="tooltip" id="acc-tip-N" class="acc-tip">` appended to `body`, `position: fixed`, popover tokens (`--popover`, `--popover-foreground`, `--border`), `rounded-md` (6px), `text-xs` (12px), `max-w-xs` (20rem), small shadow. Placed above the trigger, flips below when there is no room, clamped to the viewport.
- **Dynamic text.** `data-tip-raw="…"` takes literal text (escaped) for values built at run time, for example the enabled adapter list per repo.
- **Inline hint.** `<p class="text-xs text-muted-foreground" data-hint="rd.ad"></p>` directly under the `h2` of a card. Text comes from the dictionary key `hint.rd.ad`.

### Accessibility

1. The trigger is focusable (a real `button`, or `tabindex="0"`) and has `aria-describedby` pointing at the tooltip.
2. Shows on hover (after about 150 ms) and on keyboard focus (immediately). Hides on `Escape`, blur, pointer leave and scroll.
3. The pointer can move onto the tooltip without it closing (WCAG 1.4.13 hoverable and persistent).
4. Touch fallback: tapping the trigger toggles the tooltip; tapping elsewhere closes it. No hover-only behavior.
5. Do not put links, buttons or form controls inside a tooltip. Use a help link in the page for that.
6. Respect `prefers-reduced-motion`: the 120 ms fade and 2px shift are removed.
7. Contrast follows the popover tokens, which meet 4.5:1 in light and dark.

### Timing and length

| Item | Value |
|---|---|
| Show delay (hover) | 150 ms |
| Show delay (focus) | 0 ms |
| Hide delay (pointer leave) | 100 ms, cancelled when the pointer enters the tooltip |
| Fade | 120 ms opacity, off under reduced motion |
| Max width | 20rem (`max-w-xs`) |
| Max length | two sentences, about 220 characters. Bold the term first |
| Inline hint length | one line at 1440 px, about 120 characters |

### i18n keys

- Glossary: `tip.<name>` in `shell.js`, each with `{ en, vi }`. Markup uses only the name: `data-tip="delivery"`. Per-value variants use `<group>_<value>` (`mode_hybrid`, `flag_locked`, `st_drift`, `hook_sessionStart`).
- Page hints: `hint.<page>.<card>` (`hint.rd.ad`, `hint.ov.ws`) registered with `ACC.dict({ key: { en, vi } })` before `ACC.shell(...)`.
- Page strings: `data-t="key"` (also `data-t-ph` for placeholders). If the key is missing the English markup stays.
- The language switch reloads the page, so tooltips and hints are rebuilt in the new language. After rendering rows with JS call `ACC.apply(container)`.

### Mapping to shadcn

| ACC | shadcn/ui |
|---|---|
| `.acc-tip` popover | `Tooltip` + `TooltipContent` (`bg-popover text-popover-foreground`, `rounded-md`, `text-xs`) |
| ⓘ button | `TooltipTrigger asChild` around a `Button variant="ghost" size="icon"` |
| Delay 150 ms | `TooltipProvider delayDuration={150}` |
| Badge trigger | `TooltipTrigger asChild` around `Badge` (make it focusable) |

The Animate UI tooltip is not used. If the animation is wanted later, add only `tooltip` from Animate UI and keep the same tokens and timing. The `Tooltip` primitives from Radix already handle Escape, focus, collision flipping and `aria-describedby`.

### Glossary

| Term | EN | VI |
|---|---|---|
| Delivery | How generated files live in the repo. **local**: written but kept out of git through `.git/info/exclude`. **committed**: generated files are committed to the repo. | Cách file sinh ra nằm trong repo. **local**: được ghi nhưng không vào git nhờ `.git/info/exclude`. **committed**: file sinh ra được commit vào repo. |
| Content mode | How many rules are written as files. **full**: all rules as files. **hybrid**: bootstrap rule, critical rules, MCP config and hooks stay in the repo; the rest comes from ACC MCP. **mcp-only**: only bootstrap + MCP config; ACC MCP serves everything else. | Bao nhiêu rule được ghi thành file. **full**: toàn bộ rule dạng file. **hybrid**: repo giữ bootstrap rule, rule critical, cấu hình MCP và hooks; phần còn lại lấy qua ACC MCP. **mcp-only**: chỉ bootstrap + cấu hình MCP; mọi thứ khác do ACC MCP phục vụ. |
| Rules version | Semver of the registry snapshot this repo is pinned to. | Semver của bản snapshot registry mà repo này đang ghim. |
| Rule mode | When a rule applies. **always**: every session. **glob**: when touched paths match. **auto**: the agent picks it by description. **manual**: only when the user invokes it. | Khi nào rule được áp dụng. **always**: mọi session. **glob**: khi đường dẫn khớp pattern. **auto**: agent tự chọn theo mô tả. **manual**: chỉ khi người dùng gọi. |
| Scope | **user**: applies to you on every project on this machine. **workspace**: only inside one repo. | **user**: áp dụng cho bạn ở mọi project trên máy này. **workspace**: chỉ trong một repo. |
| Flags | **locked**: cannot be edited or overridden locally; drift is restored automatically. **critical**: always written as a file, even in hybrid and mcp-only. | **locked**: không thể sửa hay ghi đè ở local; drift được tự khôi phục. **critical**: luôn được ghi thành file, kể cả ở hybrid và mcp-only. |
| Delivered via | **file**: written into the repo. **MCP**: the agent fetches it from the ACC MCP server on demand. | **file**: được ghi vào repo. **MCP**: agent lấy từ ACC MCP server khi cần. |
| Drift | A generated file on disk no longer matches what ACC rendered (hash differs). The number is how many files differ. | File sinh ra trên đĩa không còn khớp bản ACC render (hash khác). Con số là số file lệch. |
| Synced | Every generated file matches the expected hash. | Mọi file sinh ra đều khớp hash mong đợi. |
| Skipped | The file is already tracked by git, so ACC leaves it alone (tracked-skipped). | File đã được git theo dõi nên ACC không đụng tới (tracked-skipped). |
| Disabled | Turned off for this workspace. ACC stops updating its files; files already on disk stay. | Đã tắt cho workspace này. ACC ngừng cập nhật file; file đã có trên đĩa vẫn giữ. |
| Running | A sync is in progress right now. | Đang có một lần sync chạy. |
| Error | The last run failed, for example the path was not found. | Lần chạy gần nhất thất bại, ví dụ không tìm thấy đường dẫn. |
| Expected hash | sha256 of the output ACC renders from the registry for this file. | sha256 của nội dung ACC render từ registry cho file này. |
| Actual hash | sha256 of the file currently on disk. If it differs from the expected hash, the file has drifted. | sha256 của file hiện có trên đĩa. Khác expected hash nghĩa là file đã drift. |
| MCP transport | **stdio**: the agent starts a local process. **http**: the agent connects to a URL. | **stdio**: agent chạy một process cục bộ. **http**: agent kết nối tới một URL. |
| sessionStart | Runs when an agent session opens. ACC checks hashes and restores locked and critical files. | Chạy khi session agent mở. ACC kiểm tra hash và khôi phục file locked, critical. |
| postToolUse | Runs after the agent uses a tool, such as editing a file. ACC records any drift it caused. | Chạy sau khi agent dùng một tool. ACC ghi nhận drift do thao tác đó gây ra. |
| preToolUse | Runs before the agent uses a tool. Can warn or block a change to a locked file. | Chạy trước khi agent dùng tool. Có thể cảnh báo hoặc chặn sửa file locked. |
| stop | Runs when the agent finishes its turn. ACC does a final drift check. | Chạy khi agent kết thúc lượt. ACC kiểm tra drift lần cuối. |
| Rules source | How the agent got your rules in a session. **MCP**: it called `get_rules` on ACC MCP. **In repo**: only rule files in the repo were available. **None**: no rules reached it. Badges: "Got rules (MCP)", "Rules in repo only", "No rules". | Agent nhận rules bằng cách nào trong phiên. **MCP**: đã gọi `get_rules`. **Trong repo**: chỉ có file rule trong repo. **Không**: không có rule nào. Badge: "Có rules (MCP)", "Rules chỉ trong repo", "Không có rules". |
| Locked file edited | The agent changed a file ACC marks locked or critical. It also shows in the Drift tab. | Agent đã sửa file ACC đánh dấu locked hoặc critical. File cũng hiện ở tab Drift. |
| Inferred session | The tool sent no session id, so ACC grouped events by repo, tool and time gap. | Công cụ không gửi session id nên ACC gom event theo repo, công cụ và khoảng thời gian. |
| Hook health | When ACC last got an event per AI tool and repo. "Not reporting" = installed but nothing arrived. | Lần gần nhất ACC nhận event theo công cụ AI và repo. "Chưa báo" = đã cài nhưng chưa có event. |
| Adapter | The generator for one AI tool (Cursor, Kiro, AGENTS.md…). Turns registry content into that tool’s files. | Bộ sinh file cho một công cụ AI (Cursor, Kiro, AGENTS.md…). |
| Last sync | When ACC last wrote or verified the repo’s generated files, and on which machine. | Lần gần nhất ACC ghi hoặc xác minh file sinh của repo, và trên máy nào. |
| Machine | The computer that ran the action. Detected automatically at `acc init`. | Máy tính đã chạy thao tác. Tự phát hiện khi chạy `acc init`. |

The glossary text lives in `mockups/shell.js` (`GL`). Keep this table and `GL` in sync.

## Navigation model (Task 4)

- **Sidebar = top-level lists only.** Monitor: Overview, Agent sessions, Workspaces (count badge for open drift, currently 3), Machines, Activity. There is no standalone Drift item. Registry: Rules & Skills, Prompts, Agents, Versions. Integrations and System as before.
- **Drift lives under Workspaces.** `workspaces-drift.html` has two tabs (shadcn Tabs: `role=tablist/tab/tabpanel`, roving `tabindex`, Left/Right/Home/End keys): **All repos** (default, the repo list) and **Drift** (cross-repo drifted files, diff, bulk Restore). The tab syncs with the URL hash: `#drift` opens Drift, no hash or `#repos` opens All repos. The Drift tab label carries the count badge. Breadcrumb on the Drift tab: `ACC › Workspaces › Drift` (set with `ACC.setCrumbs`). The sidebar highlights Workspaces on both tabs. Per-repo drift stays on repo-detail. All links to drift point to `workspaces-drift.html#drift`; the ⌘K entry is labelled "Workspaces › Drift".
- **Detail pages are not in the sidebar.** They are reached by drill-down: Workspaces (the list of all repos) → `repo-detail.html`; Rules & Skills → `rule-detail.html` or `skill-detail.html`. Other pages link repo names to the repo detail page, and ⌘K lists repos, rules and skills.
- **Breadcrumb** is built by `ACC.shell(key, { title, crumbs, parent, back })`. Defaults for `repo`, `rule`, `skill` live in `DETAIL` in `shell.js`. Examples: `ACC › Workspaces › example-repo`, `ACC › Registry › Rules & Skills › framework/nextjs-app-router`. Intermediate crumbs are links, the last one has `aria-current="page"`. Labels follow the EN/VI switch.
- **Parent highlight.** On a detail page the sidebar item of the parent list gets `aria-current="page"` (repo → Workspaces, rule/skill → Rules & Skills).
- **Back link.** A small "← Back to Workspaces" or "← Back to Rules & Skills" link sits above the page title.
- **Agent sessions (Phase 1).** `/sessions` sits right below Overview in Monitor (icon `messages`, label "Agent sessions" / "Phiên làm việc của AI"). Its filters (repo, AI tool, status, range, "No rules", "Locked file edited") live in the URL hash, for example `#tool=kiro&norules=1&range=7`. `/sessions/[id]` (`session-detail.html#<id>`) is drill-down only: row click, or a related session in a Workflow feature panel. Breadcrumb `ACC › Agent sessions › ses_…`, sidebar highlights Agent sessions, back link "← Back to Agent sessions". `DETAIL.session` in `shell.js` holds the defaults. The Session detail links to Workflow (`workflow.html#<feature>`), Repo detail and the Drift tab (`workspaces-drift.html#drift`).
- **Workflow (Phase 1).** `/workflow` has no run button. A repo picker, a 7-stage pipeline (specify → clarify → plan → tasks → implement → converge → done, spec §13), a features table (stage, task bar, Sessions, AI tools, updated) and a side panel with artifacts and related sessions. The selected feature is kept in the URL hash.
- `index.html` lists the detail pages (repo, rule, skill, session) in their own group "Detail pages (reached by drill-down)".

## Scrollbars (Task 4 addendum)

Mirrors the owner's example-repo `.scrollbar-thin`, mapped to ACC tokens so it follows light and dark themes.

| Part | Value |
|---|---|
| Size | 4 px wide and high |
| Track | `transparent` (page, sidebar, panes) |
| Thumb | `color-mix(in oklch, var(--primary) 45%, transparent)`, `border-radius: 4px` |
| Thumb hover | `var(--primary)` |
| Corner | `transparent` |
| Firefox | `scrollbar-width: thin; scrollbar-color: <thumb> <track>` (Firefox has no hover state) |

Applies globally (`*`, `html`) to every scrollable area: page, sidebar, tables, code and diff panes, dialogs and the ⌘K list. `.scrollbar-thin` gives the same rules to a single element when the global rule is not loaded. A 4 px thumb is a small pointer target; scrolling by wheel, trackpad, touch and keyboard is unaffected, and nothing depends on grabbing the bar.

Tailwind v4 utility (app, `globals.css`):

```css
@utility scrollbar-thin {
  scrollbar-width: thin;
  scrollbar-color: color-mix(in oklch, var(--primary) 45%, transparent) transparent;
  &::-webkit-scrollbar { width: 4px; height: 4px; }
  &::-webkit-scrollbar-track { background: transparent; }
  &::-webkit-scrollbar-thumb { background: color-mix(in oklch, var(--primary) 45%, transparent); border-radius: 4px; }
  &::-webkit-scrollbar-thumb:hover { background: var(--primary); }
  &::-webkit-scrollbar-corner { background: transparent; }
}
```

Global rule:

```css
@layer base {
  html, * {
    scrollbar-width: thin;
    scrollbar-color: color-mix(in oklch, var(--primary) 45%, transparent) transparent;
  }
  *::-webkit-scrollbar { width: 4px; height: 4px; }
  *::-webkit-scrollbar-track { background: transparent; }
  *::-webkit-scrollbar-thumb { background: color-mix(in oklch, var(--primary) 45%, transparent); border-radius: 4px; }
  *::-webkit-scrollbar-thumb:hover { background: var(--primary); }
  *::-webkit-scrollbar-corner { background: transparent; }
}
```

In the mockups the same rules sit in `mockups/shell.css`, which every page loads.
