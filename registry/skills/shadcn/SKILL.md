---
name: shadcn
description: >-
  Manages shadcn/ui components and projects — adding, searching, fixing, styling,
  and composing UI. Use when working with shadcn/ui, components.json, registries,
  presets, or design-system work with the shadcn CLI.
invocation: auto
scope: workspace
enabled: false
tags: [ui, shadcn, components]
---

# shadcn/ui

Components are added as source into the project via the CLI. Run CLI commands with the
project's package runner (`npx shadcn@latest`, `pnpm dlx shadcn@latest`, or
`bunx --bun shadcn@latest`).

## Project context

1. Read `components.json` when present.
2. Prefer `npx shadcn@latest info --json` for installed components and aliases.
3. Use `npx shadcn@latest docs <component>` for docs and examples.
4. When the **shadcn** MCP tool is enabled for the workspace (`acc tools enable shadcn`),
   use its registry search/view/install tools instead of guessing component APIs.

## Principles

1. Search registries before writing custom UI (`npx shadcn@latest search`).
2. Compose existing primitives; do not reinvent layout shells.
3. Prefer built-in variants (`variant`, `size`) over one-off class overrides.
4. Use semantic tokens (`bg-primary`, `text-muted-foreground`), never raw palette classes.

## Critical rules

- `className` for layout only; do not override component colors or typography.
- Prefer `flex` + `gap-*` over `space-x-*` / `space-y-*`.
- Use `cn()` for conditional classes.
- Forms: `FieldGroup` + `Field`; validation uses `data-invalid` / `aria-invalid`.
- Overlay components need a Title (`DialogTitle`, `SheetTitle`, `DrawerTitle`).
- Items live inside their Group (`SelectItem` → `SelectGroup`, and the same for menus).
- Icons inside `Button` use `data-icon`; do not size icons inside components by hand.

## MCP

Enable the workspace tool so agents get the shadcn MCP server:

```bash
acc tools enable shadcn --workspace <id>
```

That writes `npx shadcn@latest mcp` into the repo MCP files. Pair it with
`acc skill on shadcn --workspace <id>` then `acc sync` so this skill is delivered too.

Adapted from the official shadcn/ui skill (MIT). Full upstream skill:
https://github.com/shadcn-ui/ui/tree/main/skills/shadcn
