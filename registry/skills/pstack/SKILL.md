---
name: pstack
description: >-
  Rigorous engineering workflow (poteto-mode): match the task to a playbook, keep
  diffs small, verify with runtime evidence, and unslop prose before shipping.
  Use for /pstack, poteto-mode, or when the user asks for a verified engineering run.
invocation: manual
scope: workspace
enabled: false
tags: [workflow, pstack, verification]
---

# pstack workflow

Lean ACC entry for the pstack / poteto-mode workflow. Turn it on for a workspace, sync,
then invoke it by name (or ask the agent to follow this skill).

```bash
acc skill on pstack --workspace <id>
acc sync <repo>
```

Sessions launch with an **agent** profile (`acc run` / Console agent picker), not a skill
id. Skills reach the session after sync (skill folders) or on demand through MCP
`get_skill` / `acc://skills/pstack`. Select this skill, sync, then start or continue the
session so the agent can load it.

## How to run a task

1. Restate the goal and the smallest change that meets it.
2. Match the request to one playbook and work that playbook's steps in order.
3. Prefer runtime evidence over "it compiles". Reproduce bugs before fixing them.
4. Name the data shape before writing logic; keep the diff minimal.
5. Before commit: remove slop, avoid narrating comments, and verify the real artifact.

## Playbooks (pick one)

| Playbook | Use when |
|---|---|
| investigation | Read-only: how/why something works |
| bug fix | Reproduce, root-cause, fix, verify |
| feature | New behavior from a named data shape |
| refactoring | Behavior-preserving structure change |
| perf | Measured slowness against a baseline |
| prototype | Cheap fork to settle a design choice |
| shipping | Independently verify, then land |
| opening a pr | Small commits, conventional title, brief body |

## Non-negotiables

- Fix root causes; guards are fixes only for legitimate states.
- Test behavior users can observe, not internals.
- Do not ask the human for reversible choices; proceed and present the result.
- Pause only for irreversible actions (force-push to shared branches, deploys, deletes).

## Full stack

This skill is self-contained for ACC. For the full pstack skill set (principles, setup,
help), install upstream into the agent of your choice:

`npx skills add backnotprop/pstack`

Upstream: https://github.com/backnotprop/pstack (and Cursor plugin `pstack`).
