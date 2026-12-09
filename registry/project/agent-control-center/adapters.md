---
id: acc-adapters
title: ACC adapter conventions
description: Shape of the per-tool adapter packages and what they may write.
activation: glob
globs: ["packages/adapters/*/src/**"]
tags: [adapters]
enabled: false
priority: 50
owner: me
---
# Adapters

- Each adapter exports `adapterId` and pure `render*` functions that return `OutputFile[]` (`renderX` for rules, `renderXSkills`, `renderXMcp`, `renderXHooks`, `renderXSpeckitSkills`). They do not read or write the disk; `syncRepo` in `@acc/cli` does that, so hashing, drift and git excludes work the same for every tool.
- A rendered file's `path` is relative to the repo (or home for `scope: 'user'`). Its content must be stable: same input, same bytes, `\n` endings.
- Spec Kit skills are Spec Kit's text copied unchanged. An adapter never edits the source copies and the engine never writes into a folder that Spec Kit manages.
- Add a test beside the adapter for every new path or format, and record changed tool paths in `.agents/specs/spec-phase0.md` §7 (Target adapter).
