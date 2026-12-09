---
id: acc-dashboard-design
title: ACC dashboard design
description: "Use when changing the ACC dashboard UI (apps/web, packages/ui): components, layout, colors, motion, copy."
activation: auto
tags: [ui, design, dashboard, shadcn, animate-ui, tailwind, tokens, i18n, motion, components]
priority: 50
owner: me
---
# ACC dashboard design

Short rules for UI work. The full sources are `docs/design/design-system.md` (principles, color, motion, components,
write actions), `docs/design/tokens.css` (the color tokens) and `docs/design/README.md` (the decisions). If this
summary and `docs/design/` disagree, `docs/design/` wins.

## Components

- shadcn first. Build screens from the primitives in `@acc/ui` (`packages/ui/src/components`). Never hand-roll a
  button, dialog, tabs, tooltip, table or input that already exists there.
- A new primitive goes into `@acc/ui` first (add shadcn components one at a time with the CLI), then the app imports
  it. Primitives never live in `apps/web`.
- Compose, do not fork: a widget that two features use goes to `apps/web/src/components/common`, a shell piece to
  `components/layout`.
- Icons are lucide-style SVG. Fonts are Geist Sans and Geist Mono through `next/font`, with no third-party font request.
- Charts are hand-drawn SVG. There is no chart library.

## Color

- Use tokens only (`bg-background`, `text-foreground`, `text-muted-foreground`, `border`, `bg-primary`, status
  tokens). No hex, rgb or raw Tailwind palette colors in components. Tokens are defined in `docs/design/tokens.css` and
  mirrored 1:1 in `apps/web/src/app/globals.css`.
- The palette is cool: navy primary, cyan accent, white, silver and slate neutrals.
- **No yellow, brown, beige, ochre, khaki or warm gold anywhere**, including charts and status colors. Drift is
  magenta, running is cyan, synced is green.
- Light and dark both ship. The theme follows the OS with a Light / Dark / System toggle. Text contrast is at least
  4.5:1, and 3:1 for UI parts such as focus rings.
- Never carry meaning by color alone: a status also changes icon and label.

## Motion

- Motion goes through Animate UI (`@animate-ui/*`, built on `motion`) primitives in `@acc/ui`. Add only the
  components a screen uses. No decorative background effects.
- Animate opacity and transform only. Durations: 120 ms (hover, press), 200 ms (menu, tab), 320 ms (dialog, page).
  Animate on change, not on every data refresh.
- Respect reduced motion: use `useReducedMotion()` in motion components and keep the global reduced-motion CSS from
  `tokens.css`. Transitions become instant, counters jump to the value.

## Files and folders

- File names are kebab-case (`confirm-dialog.tsx`). Component names are PascalCase. Tests sit beside the file as
  `*.test.ts`. No barrel files (`index.ts`).
- `apps/web/src/app/` holds routes only. Each URL area is a feature folder `features/<name>/` with `components/`,
  `server/`, `lib/` and `dict.ts`. Add a new feature to `FEATURES` in `apps/web/eslint.config.mjs`.
- ESLint enforces the imports: use `@/...` outside the current folder and `./` for the same folder, never `../`. A
  feature never imports another feature or `@/app/*`. When one feature must show another's view, the page in `app/`
  builds it and passes it as a prop. More detail is in the `acc-web-conventions` rule.

## Write actions

- Every action that writes (sync, restore, enable, disable, add, remove, update) opens a confirm dialog (`components/common/confirm.tsx`)
  before it runs. The dialog shows the exact `acc ...` CLI equivalent, for example `acc sync <ws>` or
  `acc sync <ws> --force`. Destructive actions use the destructive variant and say what is overwritten.
- Actions that are not built yet are shown disabled with a tag and a tooltip that says what to do today. The
  per-action table is in `design-system.md` §15.

## Copy and i18n

- All UI text lives in the `en` and `vi` dictionaries: shell strings in `lib/i18n/shell-dict.ts`, page strings in
  `features/<name>/dict.ts`. Add every key to both languages in the same change. No hard-coded strings in JSX,
  including `aria-label`, `title` and placeholders.
- Help text is a tooltip on jargon or a one-line muted hint under a card title (`components/common/tip.tsx`).
- The "Redact names" toggle masks workspace, repo and machine names, so render those names through the redact helper
  (`components/common/redact.tsx`).

## Before you finish

- Check both themes and both languages, keyboard focus and reduced motion.
- Run `pnpm lint`, `pnpm typecheck` and `pnpm test`.
