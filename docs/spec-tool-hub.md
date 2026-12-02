# Spec: tool hub and the single `.acc/` folder

Status: draft for build on branch `feat/tool-hub`. Facts come from two probes (Kiro CLI, Cursor CLI, Spec Kit
1.0.14.dev0, CodeGraph 1.1.0, macOS) and from vendor docs for Claude Code and Codex. Windows was not tested.

## Decisions (owner, not reopened)

1. Spec Kit stays at the repo root: `.specify/` and `specs/` are real folders the team commits. No links.
2. Everything else ACC owns for a repo lives in `.acc/`, excluded through `.git/info/exclude`:
   `.acc/rules/<id>.md`, `.acc/skills/<name>/SKILL.md`, `.acc/codegraph/`, `.acc/manifest.json`.
3. Per-tool files become symlinks into `.acc/`:
   - `.cursor/rules/acc/<id>.mdc`, `.kiro/steering/acc-<id>.md`, `.claude/rules/acc/<id>.md`: one link per rule.
   - `.kiro/skills`, `.claude/skills`, `.agents/skills` (Cursor and Codex): links to `.acc/skills`.
   - Setting `link: auto | copy`. `auto` = symlink, copy on EPERM/EACCES or on Windows without privilege.
   - Stay real files: MCP configs, hook files, the `AGENTS.md` region, `AGENTS.override.md`, `CLAUDE.local.md`,
     `.codex/config.toml`.
4. The engine gets a link write path and a link-aware drift check (see Engine).
5. A tool registry describes each tool. Initial tools: CodeGraph (on), Archify (on), Spec Kit (off), Figma MCP (off).
6. Tools install on demand when the first workspace enables them. A new system prerequisite is confirmed first.
7. Tools are switched per workspace (add dialog, CLI flag, workspace settings). Off removes the MCP entry, skills and
   links from that repo. Data such as `.acc/codegraph` is deleted only after confirmation.
8. The ACC MCP server gets `acc_search_tool` and `acc_call_tool` for tool servers marked `gateway: true`.
9. Fix: `registry/speckit/preset/` gets a valid `preset.yml`.
10. Fix: sync deletes files ACC generated for a disabled target (hash match only).

## Decisions I had to make

- **CodeGraph telemetry is off through `env`, not `--no-telemetry`.** `codegraph serve` of 1.1.0 answers `error: unknown option '--no-telemetry'`
  (found in the manual run), so the registry has no flag and the MCP entry carries `CODEGRAPH_TELEMETRY=0` and `DO_NOT_TRACK=1` as `env`
  (Cursor, Kiro, Claude `env`; Codex `[mcp_servers.<id>.env]`). The adapters now render `env` and, for hosted servers, `url`.

- **Union rule file.** One source per rule, `.acc/rules/<id>.md`, with the frontmatter keys `name`, `description`,
  `alwaysApply`, `globs` (comma string, Cursor), `inclusion`, `paths` (list, Claude), `fileMatchPattern` (list, Kiro).
  Cursor and Kiro ignore keys they do not know (tested), Claude reads only `paths` (docs).
- **Claude auto/manual rules** stay real skill files (`.claude/skills/<id>/SKILL.md`): a link in `.claude/rules/` with
  no `paths` would load on every start, which is not what `auto` or `manual` mean.
- **Skill dir links fall back to per-skill links** when another real file would land inside the linked folder (Spec Kit
  copies in `.claude/skills/speckit-*`, `.kiro/skills/speckit-*`). Otherwise a write would land in `.acc/skills`.
- **Merged files are never deleted** when a target is turned off (decision 10): `mcp.json`, `hooks.json`, `settings*.json`,
  `config.toml`, `AGENTS.md` mix ACC entries with the user's. They are reported, not removed.
- **Links only with `delivery: local`.** With `delivery: commit` the per-tool files are meant to be committed, and a
  committed link into an excluded `.acc/` would dangle for everyone else, so they stay real files.
- **Link hash.** `managed_files.hash` of a link is the hash of its source content. A link is intact when `readlink`
  gives the expected relative target. The mode used per path is kept in `.acc/manifest.json`.
- **Skills in `hybrid` mode.** Rule/tool skills always go to `.acc/skills` (tool skills need it); the `contentMode`
  switch only decides whether registry skills are written.

## Graphify finding

What it is: `graphify` (PyPI `graphifyy`, repo `Graphify-Labs/graphify`, Apache-2.0 per README badge, a MIT file
is also listed). It maps a folder (code, docs, PDFs, images, video) into `graphify-out/{graph.html, graph.json,
GRAPH_REPORT.md}`. Code is parsed with tree-sitter locally; docs, PDFs and images go through the assistant's model or a
configured API key. Needs Python 3.11 to 3.14 and `uv` or `pipx`. The `graphify install` / `graphify <tool> install`
commands write into the assistant's own config (same pattern as `codegraph install`, which ACC must never run). The
README promotes a hosted product ("always-on" cloud graph, sign-up link).

Verdict: **not added.** It overlaps CodeGraph (AST graph, callers, impact) for code, its extra value is the semantic
pass over docs and media, and that pass sends content to a model or an API key, which breaks the "data stays on the
machine, no account" rule of ACC. It has no MCP server flag we could pin without its installer rewriting tool configs,
and no telemetry switch was documented. Revisit if the code-only mode gets a documented MCP entry and a no-telemetry
flag. The registry format below can hold it with `default: false` once that is true.

## Data model

`registry/tools/<id>.yaml` (zod-validated in `@acc/core`):

```yaml
id: codegraph
name: CodeGraph
version: '1.1.0'            # pinned
default: true
kinds: [cli, mcp]           # mcp | skill | cli
prereqs: [node]             # node | uv
install:
  method: npm               # npm | uv | vendored | none
  package: '@colbymchenry/codegraph'
  bin: codegraph
privacy:
  env: { CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1' }   # also written as `env` of the MCP entry
  flags: []                                              # appended to the MCP args when a tool has a flag for it
mcp:
  command: codegraph
  args: [serve, --mcp]
  gateway: false
data: [{ path: .acc/codegraph, link: .codegraph }]
cleanup: [.acc/codegraph]   # deleted only after confirmation
```

`workspace_tools(workspace_id, tool_id, enabled, updated_at)` in `acc.db`. No row means the registry default.
Machine installs live in `<ACC_HOME>/tools/<id>/` with `<ACC_HOME>/tools/state.json` (installed version, bin path).

`.acc/manifest.json`: `{ version: 1, link: 'auto'|'copy', entries: { "<path>": { kind: 'link'|'copy', target } } }`.

## Engine

- `OutputFile.linkTo` names the `.acc/` source of a per-tool file. `syncRepo` writes the source (real file, normal
  hash and drift) and then the link.
- `linkFile(repo, path, target)`: no-op when `readlink` already matches; creates parents; relative target; on
  EPERM/EACCES (or `link: copy`) writes a copy of the source instead and records `kind: copy`.
- Drift: link intact if `readlink` matches; a real file where a link should be is `drift`; a missing one is `missing`.
- Migration: an existing real file is replaced by a link only when its hash equals the hash ACC stored for it (or
  equals the new source content). Otherwise it is reported as `kept-modified` and left alone.
- Exclude block gets `.acc/` plus each link path (links live in tool folders that may hold the user's files).

## CLI and web

- `acc tools list|enable <ids> --workspace <id>|disable <ids> --workspace <id> [--yes]|install <id> [--yes]`.
- `acc workspace add` / `acc sync` accept `--tools codegraph,archify` and `--skip-tools`; without a flag and on a TTY
  the CLI asks, with registry defaults.
- `acc doctor` prints one line per tool: installed version, pinned version, missing prerequisite.
- Web: Add workspace dialog shows one checkbox per tool (defaults from the registry); workspace settings edits them.
  Disabling asks whether to delete tool data.

## Gateway

`acc_search_tool(query)` lists tools of enabled `gateway: true` servers whose name or description matches.
`acc_call_tool(server, tool, args)` starts that server over stdio (MCP SDK client), calls the tool, returns the
content and closes it. Tool servers with `gateway: false` stay declared directly in each agent's MCP file.

## Test plan

Unit: union frontmatter, link create/skip/replace, copy fallback (injected `symlink` that throws EPERM), drift on link,
migration (match and mismatch), disabled-target cleanup (match, edited, merged file), preset manifest parse, registry
schema, tool toggle (DB, files removed), gateway search and call against a fake stdio server.
Manual on a temp repo and temp `ACC_HOME`: sync creates links for the four tools, a second sync changes nothing,
copy mode works, CodeGraph on indexes through `.codegraph`, off removes MCP entry and links, gateway calls a CodeGraph
tool, the Add workspace dialog on port 3457 shows the toggles. Telemetry off for every third-party tool.
