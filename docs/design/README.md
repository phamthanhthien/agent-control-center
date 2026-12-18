# ACC design

The design sources the dashboard (`apps/web`) is built from.

| Path | What it is |
|---|---|
| `design-system.md` | Principles, color, typography, spacing, status semantics, motion, icons, components, accessibility, screen map, i18n, redact, write actions. Code comments cite its sections as `design-system.md §x`. |
| `tool-gateway.md` | Proposed architecture of the ACC Tool Gateway: `find_*` meta-tools, `call_tool` proxy, pinned native set, secrets, approval policy, budget measurement and rollout phases. |
| `home-repo.md` | Proposed home repo: a git repo of shared rules, skills, role presets, workspace manifests, project rules and published memories, read as a layer on top of the packaged registry. |
| `rules-audit.md` | Proposed rules audit: `/correct` and `record_correction`, rule statements checked against repo facts, lint, type, test and hook suggestions, and the Library → Rules audit view. |
| `team-mode.md` | Proposed team mode: chief, director and specialist positions with model tiers, `start_session` by role, shared team files, and the Sessions watchdog for stuck, looping and drifting sessions. |
| `safe-config-writes.md` | Proposed write path for files ACC does not own: one atomic helper, backups with `acc config restore`, schema and lost-key checks, and a merge that keeps the person's fields. |
| `tokens.css` | shadcn-compatible CSS variables (`:root` and `.dark`), OKLCH with hex comments. `apps/web/src/app/globals.css` follows it 1:1. |
| `source/shell.js` | Source for the shell icon set (`I`), the shell strings (`T`), the glossary (`GL`) and the confirm dialog copy (`CONFIRM`), including the Vietnamese UI copy. `apps/web/scripts/gen-shell.mjs` reads it. |
| `source/shell.css` | Shared shell styles (switch, skeleton, dialog, density, redact). Copied into `globals.css`. |

`design-system/acc/MASTER.md` at the repo root is the short checklist for agents. If it disagrees with this folder,
this folder wins.

## Regenerating from the shell source

```sh
node apps/web/scripts/gen-shell.mjs
```

This rewrites `apps/web/src/components/common/icon-paths.ts` and `apps/web/src/lib/i18n/shell-dict.ts` from
`source/shell.js`. Run Prettier on the output afterwards. `icon-paths.ts` is reproduced exactly. `shell-dict.ts` has been
edited by hand since it was generated (live placeholders in the confirm copy, the `tip.from_git` entry), so
regenerating it would overwrite those edits. Review the diff before you commit it.

## Decisions

- **Theme.** Follows the OS (`prefers-color-scheme`) with a Light / Dark / System toggle (`design-system.md` §1, §12).
- **Palette.** Navy and cyan cool palette with white, silver and cool-slate neutrals. No yellow, brown, beige, ochre,
  khaki or warm gold anywhere, including charts and status colors (§2). The `drift` magenta passes AA contrast (§2.4).
- **Charts.** Hand-drawn SVG, no chart library (§8.5).
- **Diff viewer.** `react-diff-view`, with Monaco `DiffEditor` loaded on demand for very large files (§8.6).
- **Writes.** Every write action has a confirm dialog and shows the equivalent `acc ...` command (§15). Authoring rules,
  skills, prompts and agents in the UI is not available yet and is shown as "Coming later".
- **Machines.** Detected at `acc init`, read-only in the UI (§16).
- **Language.** English and Vietnamese. The Vietnamese strings in `source/shell.js` are the app's UI copy (§13).
- **Redact names.** A toggle masks workspace, repo and machine names for screenshots (§14).
