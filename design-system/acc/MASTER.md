# Design System Master File: Agent Control Center (ACC)

> **LOGIC:** When building a page, read this file, then `design-system/acc/pages/<page>.md` if it exists. A page file
> overrides this file. Both are summaries: **`docs/design/` is the source of truth** (`design-system.md`, `tokens.css`,
> `mockups/*.html`, `mockups/shell.css`, `mockups/shell.js`). If this file and `docs/design/` disagree, `docs/design/`
> wins and this file must be fixed.

---

**Project:** Agent Control Center (ACC)
**Product:** Local-first developer dashboard for rules sync, drift, machines and agent integrations. Dense, data-heavy,
monitoring and operations. Not a landing page and not a marketing site.
**Platform:** Desktop web, laptop first (content max width 1440 px).
**Stack:** Next.js App Router (`apps/web`), shadcn/ui added one component at a time into `packages/ui`, Animate UI
(Page Transition, Tabs, Tooltip, Dialog, Counting Number, Highlight, Shimmering Text), lucide-style icons, Tailwind v4,
Geist Sans and Geist Mono.
**Generated with:** UI UX Pro Max 2.15.0 (`.kiro/steering/ui-ux-pro-max`), used as a reviewer and gap-finder only.
Query: `"developer dashboard monitoring ops dense data" --design-system --density 8 --variance 3 --motion 3`.

---

## 1. Approved decisions (do not change)

| Area | Decision | Where it lives |
|---|---|---|
| Palette | Thủy (Water) palette supported by Kim (Metal). Navy primary, white/silver/cool-slate neutrals, cyan accent. **No yellow, brown, beige, ochre, khaki or warm gold (Thổ / Earth) anywhere**, including charts and status colors | `docs/design/tokens.css`, `design-system.md` §2 |
| Theme | Follows the OS (`prefers-color-scheme`) with a Light / Dark / System toggle in the top bar and in Settings. Applied before first paint by the boot script in `app/layout.tsx` | `lib/prefs.ts`, `layout.tsx` |
| Language | EN and VI. Shell strings from `shell.js` `T`, glossary from `GL`, page strings from page dictionaries | `lib/i18n/shell-dict.ts`, `lib/i18n/*`, `features/<name>/dict.ts` |
| Privacy | "Redact names" eye toggle masks workspace, repo and machine names (`repo-•••`, `machine-•••`) | `components/common/redact.tsx` |
| Navigation | Grouped sidebar Monitor / Registry / Integrations / System with icons. Drift count badge on Workspaces. Detail pages (repo, rule, skill) are reached by drill-down only, never from the sidebar; the sidebar highlights the parent. Drift is a tab of Workspaces (`/workspaces#drift`) | `components/layout/nav.ts`, `design-system.md` "Navigation model" |
| Top bar | Breadcrumb, centered ⌘K search, machine chip (read-only menu), `rules@x.y.z` chip, EN/VI, redact eye, theme toggle | `components/layout/shell.tsx` |
| Help | Tooltips (ⓘ or a badge as trigger) on metrics and jargon, one-line muted hints under card titles | `components/common/tip.tsx`, `lib/i18n/use-i18n.tsx` |
| Writes | Every write action opens a confirm dialog with the exact `acc …` CLI equivalent. Authoring in the UI is "Coming later" | `components/common/confirm.tsx`, `design-system.md` §15 |
| Scrollbars | 4 px thin scrollbars everywhere (page, sidebar, tables, code panes, dialogs, ⌘K list), mirroring shop-web `.scrollbar-thin` | `globals.css` |
| Fidelity | Pages match `docs/design/mockups/*.html` markup, classes, copy and section order. Only data values and links differ | every route |

### Rejected skill suggestions

The skill's generated system was reviewed and these parts were **not** adopted because they break the approved
decisions:

| Skill suggestion | Why rejected | Kept instead |
|---|---|---|
| Primary `#16A34A` green, background `#F0FDF4`, border `#BBF7D0` | Not Thủy/Kim; green is reserved for the `synced` status | Navy `#1e3a8a` / `#60a5fa`, slate neutrals |
| "Maintenance amber" status color | Earth hue (Thổ) | Drift = magenta, Running = cyan |
| Fira Code / Fira Sans from Google Fonts CDN | Approved fonts are Geist via `next/font` (no third-party font request) | Geist Sans, Geist Mono |
| Pattern "Real-Time / Operations Landing" (hero, How it works, Start trial CTA) | ACC is an app, not a landing page | Mockup page layouts |
| GSAP ScrollTrigger reveal | No GSAP in the stack; motion only explains change (§6) | Animate UI per `design-system.md` §6 |
| `--space-*` variable table (2–32 px) | Spacing already fixed by the Tailwind 4 px scale in the mockups | Tailwind scale, `design-system.md` §4 |

---

## 2. Global rules

### 2.1 Color palette (from `docs/design/tokens.css`, OKLCH is the source of truth)

| Role | Light | Dark | CSS variable |
|---|---|---|---|
| Background | `#f8fafc` | `#020617` | `--background` |
| Foreground | `#0f172a` | `#f1f5f9` | `--foreground` |
| Card | `#ffffff` | `#0f172a` | `--card` |
| Popover | `#ffffff` | `#1e293b` | `--popover` |
| Primary | `#1e3a8a` deep navy | `#60a5fa` | `--primary` |
| Primary foreground | `#f8fafc` | `#020617` | `--primary-foreground` |
| Secondary / Muted | `#f1f5f9` | `#1e293b` | `--secondary`, `--muted` |
| Muted foreground | `#475569` | `#94a3b8` | `--muted-foreground` |
| Accent | `#dbeafe` | `~#1c2f5f` | `--accent` |
| Border | `#e2e8f0` | `#1e293b` | `--border` |
| Input border | `~#7a889f` | `#64748b` | `--input` |
| Ring | primary at 55% / 60% | | `--ring` |
| Sidebar | `#f1f5f9` | `#0f172a` | `--sidebar*` |

Status (text and icon color; chip background is the same color at 12%, border at 30%):

| Status | Light | Dark | Variable | Icon |
|---|---|---|---|---|
| Synced | `#047857` | `#34d399` | `--synced` | `check` (circle-check) |
| Drift | `#a21caf` magenta | `#e879f9` | `--drift` | `alert` / `gitcompare` |
| Error | `#b91c1c` | `#f87171` | `--error` | `x` (circle-x) |
| Disabled / Skipped | `~#5b6b82` | `#94a3b8` | `--disabled` | `minus` (dashed circle) |
| Running | `#0e7490` cyan | `#22d3ee` | `--running` | `loader` (spins; pulse under reduced motion) |

Charts: `--chart-1` navy, `--chart-2` cyan, `--chart-3` emerald, `--chart-4` silver-gray, `--chart-5` fuchsia.

### 2.2 Typography

Geist Sans for UI, Geist Mono for paths, hashes, versions, code and CLI (`next/font/google`, variables
`--font-geist-sans`, `--font-geist-mono`, fed into `--font-sans` / `--font-mono`). Scale from `design-system.md` §3:
page title 20/28 600, section title 15/22 600, body 14/20, dense table 13/18, label 12/16 500, micro 11/16 uppercase
`tracking-wider` (group headings only), mono 12.5/18. `tabular-nums` on every number.

### 2.3 Spacing, radius, elevation, layout

Tailwind 4 px scale (4, 8, 12, 16, 24, 32). Page padding 24, card padding 16, gap 16. Rows: dense 32, default 36–40.
Radius 8 px base: sm 4, md 6, lg 8, xl 12. Sidebar 232 px (`w-58`), top bar 52 px (`h-13`), content max 1440 px.
Elevation: card = border only, popover = `--shadow-md`, dialog = `--shadow-lg` + `black/50` overlay.

---

## 3. Component specs

Use the mockup classes in `globals.css` (`.card`, `.btn`, `.btn-p`, `.btn-g`, `.btn-d`, `.chip .st-*`, `.tag`, `.kbd`,
`.th`, `.td`, `.lbl`, `.inp`, `.seg`, `.fchip`, `.sw`, `.navi`, `.acc-tip`, …). shadcn primitives in `packages/ui` are
restyled with tokens only and wrapped by the ACC components below.

| Component | Spec |
|---|---|
| Button | `.btn` 32 px high, `rounded-md`, 13 px medium, `bg-secondary`, hover `bg-accent`. `.btn-p` navy primary, `.btn-g` ghost, `.btn-d` destructive (`--error`). Disabled 55% opacity, `cursor: not-allowed` |
| Card | `.card` = `rounded-lg border bg-card`. Header `border-b px-4 py-3`, title 15 px semibold, one-line hint under it |
| Status chip | `.chip .st-<status>`: icon + label (never color alone), `rounded-full`, 12 px |
| Input | `.inp` 32 px, `border-input`, focus ring 2 px `--ring` |
| Tooltip | shadcn `Tooltip` restyled as `.acc-tip`: popover tokens, `rounded-md`, 12 px, max 20rem, no arrow, 150 ms hover delay, 100 ms close delay, shows on focus, Escape closes |
| Confirm dialog | AlertDialog, 30rem, icon + title + description, "CLI equivalent" box with copy, Cancel + one action (destructive variant for restore/remove), overlay `black/50` |
| Command palette | Dialog at 12vh, 36rem, grouped results (Pages, Rules, Skills, Prompts, Agents, Workspaces), ↑↓ Enter Esc |
| Switch | `.sw` `role="switch"` `aria-checked`; disabling an adapter goes through the confirm dialog |
| KPI number | Animate UI Counting Number with `initiallyStable`: real value on first render, counts only when the value changes |
| Handoff card | `components/common/handoff-card.tsx`. `.card` with title, status chip (icon + label: Running = cyan loader, Turn done = synced check, Cut off = error alert, Ended = disabled minus), goal, next step, updated time and tool, branch, changed files and failed commands as `.tag mono`. One primary button, "Copy resume prompt" (`.btn-p`), copies the real brief to the clipboard. With Redact names on, goal, next step and file names show `•••` (`<Hidden>`) and the repo name is masked by `<R>`. States: off (lock icon, link to Settings > Privacy), none (muted line). Used on the session page (under the header) and the repo page (above the tabs) |
| Threads page | `/threads`, reached from the Sessions header button and the card, not from the sidebar (the sidebar highlights Sessions). Two `.card` tables, Open threads first, then Ended. Row actions: Last session link and Copy resume prompt, both `whitespace-nowrap` |
| Handoff switches | Settings > Privacy, card "Session handoff": two global `.sw` (keep handoffs, print into new sessions) and a per-repo row with the same two switches. Global "on" means back to defaults; each switch applies at once, like the Session content switches |

---

## 4. Checklist review (UI UX Pro Max) and gaps

Checked on 2026-11-25 against the running app (`next dev`, all 22 routes) and the code. Every route was also compared
side by side with its mockup at 1440×900 (light; Overview and Workspaces also dark, Overview also VI).

| Check | Result | Evidence / action |
|---|---|---|
| Text contrast ≥ 4.5:1, both themes | **Pass** | Computed from `tokens.css`: lowest text pair is running on card 5.28:1 (light); muted-foreground on muted 6.90 (light) / 5.58 (dark). Non-text `--input` on card 3.64 / 3.74 (≥ 3:1) |
| Focus states visible | **Gap fixed** | Most controls already have `focus-visible:ring-2`. Removable `.tag` chips and bare tab buttons had none. Added a fallback `:focus-visible` outline (2 px `--ring`, offset 2) in `globals.css` |
| `cursor-pointer` on clickable elements | **Gap fixed** | Tailwind v4 sets buttons to `cursor: default`. Added a base rule for enabled `button`, `[role=button|tab|switch|option]`, `summary`, `select`, labels with inputs. Disabled controls keep `not-allowed`; tooltip triggers keep `help` |
| No emoji as icons | **Pass, one note** | No emoji in `apps/web/src`. The removable filter chip uses the text glyph `✕`, copied from `library.html`; keep while the mockup has it, replace with the `xs` icon if the mockup changes |
| Consistent icon set | **Pass** | Single lucide-style set from `shell.js` (`components/common/icon-paths.ts`), stroke 1.75, `aria-hidden` |
| `prefers-reduced-motion` | **Pass, one note** | Global CSS collapses CSS animation and transitions; Animate UI components use `useShouldReduceMotion` (Counting Number jumps, Page Transition falls back to fade). The view-transition fade is WAAPI and still runs (≈300 ms opacity); acceptable, opacity only |
| Hover transitions 150–300 ms | **Not adopted** | Mockup `.btn` and rows change color instantly; kept for 1:1 fidelity |
| No hydration warnings | **Pass** | `next dev` opened through `http://localhost` (Next 16 blocks dev resources on `127.0.0.1`, so the client never hydrates there and the check is void). All 22 routes hydrate with no session errors, both with default prefs and with dark + VI + redact stored. Preferences are read only via `useSyncExternalStore` in `lib/prefs.ts` (server snapshot = defaults); the theme is set by the boot script |
| Redact names covers real names | **Gap fixed** | `<R>` only matched the mockup samples (a vendor prefix and one machine name pattern), so real workspace and machine names leaked on 12 pages. `<R>` and `useRedact()` now get the registered names from acc.db through `RedactNamesProvider` in the shell; remaining unwrapped spots were wrapped. With redact on, no workspace or machine name is left in the page text (checked on every route). A DOM text-walker like `shell.js` was tried and rejected: it edits streamed HTML before hydration and causes mismatches |
| Class concatenation | **Bug fixed** | Several `className` templates glued tokens (`p-3opacity-80`, `space-y-4hidden`), which broke adapter-cell padding and tab hiding. All `className` templates now pad `${…}` with spaces |
| Responsive 375 / 768 / 1024 | **Open gap** | `design-system.md` §4 says the sidebar becomes a Sheet below 1024 px, but no mockup shows small screens. Not built; needs a mockup first |
| Status not by color alone | **Pass** | Every chip has icon + label |
| Live regions | **Partial** | Confirm results announce via `role="status"`. Event stream `aria-live` throttling (§10) not built because there is no live feed yet |

### Known differences from the mockups (data, not design)

- Sections whose data ACC does not record yet keep the mockup markup and show an empty or zero state: MCP call counts,
  agent sessions, workflow agent/approval data, drift detected-at time, line diffs (ACC stores hashes only).
- Confirm dialog copy comes from `shell.js` `CONFIRM`; `<Confirm vars>` replaces its sample counts, machine, rules
  version, adapter list and preset with live values. Only `/states` keeps the sample copy, because it is a reference
  page.
- Library and Prompts use a full-height master-detail layout that cancels the shell's `p-6` padding (`-m-6`), matching
  the mockups, where those pages have no main padding.

---

## 5. Motion

Per `design-system.md` §6: animate opacity and transform only, on change, never on every refresh. Durations: fast 120,
base 200, slow 320 ms; ease-out `cubic-bezier(.16,1,.3,1)`. Used: Animate UI Page Transition (fade), Tabs, Tooltip,
Dialog, Counting Number (KPI, on change), Highlight (adapter cards, palette rows), Shimmering Text (agent console
running label only). Not used: particles, backgrounds, GSAP, decorative effects.

---

## 6. Anti-patterns (do not use)

- Earth hues (yellow, amber, brown, beige, ochre, khaki, warm gold) anywhere, including charts and badges.
- Emoji as icons; mixed icon sets.
- Color as the only status signal.
- Fake or sample data presented as real (outside `/states`, which is a reference page).
- Detail pages or the Drift view as sidebar items.
- Reading `localStorage` during render (causes hydration mismatches). Use `lib/prefs.ts`.
- shadcn components inside `apps/web/src/components/ui`; they belong in `packages/ui/src/components`.
- Bulk-installing shadcn or Animate UI components.

---

## 7. Pre-delivery checklist

- [ ] Matches the mockup markup, classes, copy and section order (`docs/design/mockups/<page>.html`)
- [ ] Tokens unchanged from `docs/design/tokens.css` (except the Geist font variables)
- [ ] No emoji icons; icons from `components/common/icon`
- [ ] Clickable elements show a pointer; disabled ones `not-allowed`
- [ ] Visible focus ring on every control, in light and dark
- [ ] Text contrast ≥ 4.5:1 in both themes
- [ ] `prefers-reduced-motion` respected
- [ ] EN and VI strings for every dictionary key the mockup translates
- [ ] Repo and machine names wrapped in `<R>` (redact)
- [ ] Every write action goes through `<Confirm>` with the CLI equivalent
- [ ] No hydration warnings in `next dev`; `pnpm build`, `pnpm lint`, `pnpm test` pass
