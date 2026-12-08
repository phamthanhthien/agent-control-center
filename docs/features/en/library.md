---
title: Library
order: 9
icon: book
summary: What ACC hands out to every agent (rules, skills, prompts, agents, tools, MCP, hooks), the on/off switches, architecture diagrams and the version of the rule set.
---

# Library

The Library is where you view and control what ACC writes into a repo: rules, skills, prompts, agents, tool hub tools, MCP config and hooks. The source lives in `registry/` (shipped with the ACC install). Rules for a single repo live in `~/.acc`. Most pages are read-only. The only places that change state are the rule and skill switches, the build button on the Architecture page and the Spec Kit pages.

## Rules

Description: the page lists every rule in `registry/rules/` and the rules specific to a repo. Rules are split into groups: **ACC** (locked, every repo gets them), **Shared** (on by default for every repo), groups named after a topic for rules that are off by default (a repo turns them on when needed) and **Repo rules** (rules for one repo). Each row has a switch, the apply mode (`always`, `glob`, `auto`, `manual`), the list of repos where it is on and a `changed` label or the number of overrides. Click a row to open the right panel: default value, global choice, per-repo state, file path, a button to open the full page and a button to copy the path. The full page of a rule has these sections: frontmatter, content, the file each adapter will write, repos that receive it, lint result and release history.

- **Where to open:** [Library › Rules](/library/rules) (Library menu, Content group). The detail page is `/library/rules/<id>`.
- **CLI / MCP:** `acc rule list [--workspace <id>]`, `acc lint`. MCP: `get_rules` and the resource `acc://rules/<id>`.
- **Settings:** rule frontmatter: `id`, `title`, `description`, `activation` (`always|glob|auto|manual`), `globs`, `tags`, `scope` (`workspace|user`), `critical`, `locked`, `enabled`, `targets.include/exclude`, `priority`, `owner`, `since`. An `auto` rule requires `description`, a `glob` rule requires `globs`. `id` must be lowercase kebab-case.
- **Limits:** the **New rule** button is disabled (label `later`), use `acc rule new <id>`. The right panel and the filters (`All`, `On`, `Off`, `Overridden`) only filter in the browser, and so does the scope filter (`All`, `Global`, `This project` with a workspace picker; project means a repo's own rules and Spec Kit skills). A rule or skill that is global is left out of a repo in [project-only mode](./workspaces.md#project-only-mode) unless the repo keeps it. The full page is view-only and does not edit the rule.

## On, off and inherit switches

Description: every rule and skill has a global switch and a switch for each repo. Each switch has three values: `on`, `off`, `inherit`. The order of decision is: a locked rule is always on, then the repo choice, then the global choice, and last the default in the frontmatter (`enabled`, default `true`). Resetting to default means `inherit` and deletes the saved row. A switch does not write files right away: changes are collected, and the **Apply & sync** bar shows the number of pending changes, the equivalent CLI command and two buttons, **Discard** and **Apply & sync**. Applying writes to `acc.db` and then syncs.

- **Where to open:** [Library › Rules](/library/rules) and [Library › Skills](/library/skills) for the global switch. The per-repo switch is in the right panel of each row, and in the Rules and Skills tabs of a [Workspaces](/workspaces) page.
- **CLI / MCP:** `acc rule on|off|inherit <id> [--workspace <id>]`, `acc skill on|off|inherit <id> [--workspace <id>]`, `acc rule list`, `acc skill list`. MCP: `get_rules`, `get_skill`, `search`, `list_prompts` and `get_prompt` return only the items that are on for the session's repo.
- **Settings:** `enabled` in the frontmatter is the default. Without `--workspace`, the command changes the global switch. The CLI command prints `run acc sync <repo> to apply` because the CLI does not sync for you.
- **Limits:** `acc lint` and `acc doctor` report orphaned switches (the item no longer exists or the workspace is unknown) and how to remove them with `inherit`. A switch on a repo rule only takes effect in that repo. Spec Kit skills are only hidden from MCP and from the copies ACC writes. Spec Kit's own files are not touched.

## Locked rules

Description: a rule with `locked: true` is always on in every repo and has no switch, only a lock icon. It is used for rules ACC must have, for example `session-handoff`. Skills cannot be locked.

- **Where to open:** the **ACC** group in [Library › Rules](/library/rules).
- **CLI / MCP:** `acc rule on|off <id>` on a locked rule is rejected with the message `is locked and always on`. Only `inherit` can be used to remove an old row.
- **Settings:** `locked: true` in the rule frontmatter.
- **Limits:** if `acc.db` already has an `off` switch for a locked rule, `acc lint` reports an error and suggests `acc rule inherit <id>`.

## Repo-specific rules

Description: a rule that applies to one repo only (folder conventions, test commands, architecture) lives in `<ACC_HOME>/project/<workspace-id>/*.md`, by default `~/.acc/project/<id>/`, next to `acc.db` and `machine.yaml`. These rules do not go into the registry that is committed or packaged. Workflow: `acc rules scan` scans the repo facts, an agent drafts rules from the brief, and a draft rule has `enabled: false` until the repo turns it on. This kind of rule can only be turned on in its own repo. The global switch has no effect on it.

- **Where to open:** the **Repo rules** group in [Library › Rules](/library/rules). The switch is that repo's own switch.
- **CLI / MCP:** `acc rules scan <workspace> [--json]` writes `facts.json` into `<ACC_HOME>/project/<workspace>/`. `acc rules brief <workspace>` prints the same brief as the MCP tool `generate_repo_rules` (facts, constitution headings, existing rules, rule template, writing guide). `acc rules migrate` copies the old `registry/project/` folder into `<ACC_HOME>/project/`, keeps the original and does not overwrite existing files.
- **Settings:** `ACC_HOME` changes the root folder. For one release, `acc` still reads the old `registry/project/` folder of the registry in use.
- **Limits:** the workspace must already have run `acc sync` on this machine, otherwise the command reports `Run acc sync in that repo first`. The brief is only a suggestion. ACC checks rules only with `acc lint`, and the agent is the one who writes the file. The brief asks each new draft to set `enabled: false` and to contain no secrets.

## Skills

Description: the page lists ACC skills (`registry/skills/<name>/SKILL.md`) and a separate group for the Spec Kit skills that Spec Kit installs in each repo. They use the same switches as rules. The Spec Kit group has a source filter (`core` or an extension name), a repo column and the Spec Kit version. The right panel shows how each tool receives the skill. The detail page has the frontmatter, the instructions, the list of files in the skill folder, how each adapter receives the skill and the number of times agents called the skill through MCP (read from `mcp_calls`, metadata only).

- **Where to open:** [Library › Skills](/library/skills). Details at `/library/skills/<id>`.
- **CLI / MCP:** `acc skill new <id>`, `acc skill on|off|inherit <id> [--workspace <id>]`, `acc skill list`. MCP: `get_skill`, `get_prompt`, `list_prompts`, resource `acc://skills/<name>`.
- **Settings:** frontmatter: `name`, `description`, `tags`, `scope`, `invocation` (`auto|manual`, default `auto`), `enabled`, `targets`. Unknown keys are rejected (`strict` schema). The mode `defaults.contentMode` (`files`, `hybrid`, `mcp-only`) in `acc.config.yaml` decides whether a skill is written to files or served only through MCP.
- **Limits:** there is no button to create a skill in the UI. Spec Kit skills only show when the repo has `.specify/` and has run `acc sync` or `acc speckit status`. To change the content of a Spec Kit skill, use `specify` and presets.

## Prompts

Description: a prompt is a file `registry/prompts/<id>.md` (frontmatter `id`, `title`, `description`). The page has a list on the left with a search box. On the right are a preview of the content, a parameter table (taken from the `{{name}}` placeholders in the content, type `string`, optional) and a table of the MCP prompt calls for Cursor (`/acc/<id>`), Kiro (`@acc <id>`) and Claude Code (`/mcp__acc__<id>`). Codex has no MCP prompts, so it uses the `get_prompt` tool. The command names are only examples. Each agent decides how to show them.

- **Where to open:** [Library › Prompts](/library/prompts). The **Run in console** button opens the [Console](/console).
- **CLI / MCP:** no CLI command. MCP: `list_prompts`, `get_prompt`, and an MCP prompt with the same name as the `id`.
- **Settings:** none. The adapter switch in [Settings › AI tools](/settings/ai-tools) only changes the label between `Available` and `Adapter off`.
- **Limits:** the **Edit prompt** and **New prompt** buttons cannot be used yet (label `Coming later`). The `0 runs` column is fixed text and does not count yet. Prompts have no on/off switch, and `get_prompt` returns both prompts and skills.

## Agents

Description: the page lists subagent profiles in `registry/agents/<name>.md` (frontmatter `name`, `description`, `tools`, `model`). Select a row to see the description, the tool list, the model hint and the prompt content. At the bottom of the page is a table of subagent support for each adapter.

- **Where to open:** [Library › Agents](/library/agents). The **Manage adapters** button opens [Settings › AI tools](/settings/ai-tools).
- **CLI / MCP:** `acc agent new <id>`. There is no dedicated MCP tool.
- **Settings:** turn an adapter on or off with `acc target list|enable <id>|disable <id>` or the AI tools page.
- **Limits:** no adapter writes agent profiles to files yet. The **Rendered files** box always says `No adapter writes agent profiles yet`. The support table per adapter is a fixed description in the UI. `model` is only a hint. The **New agent** button cannot be used yet.

## Tools

Description: the tool hub is the layer of third-party tools that ACC can install into a repo, described in `registry/tools/<id>.yaml`. There are four tools: **CodeGraph** (on by default, a local code graph over MCP, installed with npm, pinned to `1.1.0`), **Archify** (on by default, a diagram skill, version `3.3.4` shipped inside the ACC repo), **Spec Kit** (off by default, the `specify` CLI, needs `uv`, pinned to `1.4.6`) and **Figma MCP** (off by default, a server hosted by Figma, ACC stores no token). The page shows the pinned version, the version installed on this machine, the default, the install method, the MCP setup (through the gateway or written into each agent's MCP file) and which workspaces have it on or off. Turning a tool off in a repo removes the MCP entry, skills and links that ACC wrote. The `.acc/codegraph` data is deleted only when you choose to delete data.

- **Where to open:** [Library › Tools](/library/tools) (Wiring group). The per-workspace switch is in the **Add workspace** dialog and in the Tools tab of a [Workspace](/workspaces).
- **CLI / MCP:** `acc tools list [--workspace <id>]`, `acc tools install <id>`, `acc tools enable <id...> [--workspace <id>]`, `acc tools disable <id...> [--workspace <id>] [--delete-data] [--yes]`, `acc sync [repo] --tools codegraph,archify`, `acc sync [repo] --skip-tools`. MCP: `acc_search_tool`, `acc_call_tool` for tools marked `gateway: true`.
- **Settings:** fields in `registry/tools/<id>.yaml`: `version`, `default`, `kinds` (`cli|mcp|skill`), `prereqs` (`node|uv`), `install.method` (`npm|uv|vendored|none`), `privacy.env`, `mcp.command/args/url/gateway`, `data`, `setup`, `cleanup`. Tools install into `<ACC_HOME>/tools/<id>/` together with `state.json`. Each tool's telemetry is turned off through environment variables in `privacy.env`.
- **Limits:** the page is view-only. Spec Kit needs `uv`, which you install yourself. ACC does not run install scripts. With `acc tools disable --delete-data`, when there is no terminal the confirmation question is answered no, unless you add `--yes`. `acc doctor` reports a missing version or one that differs from the pinned version.

### Gateway

A tool with `gateway: true` (currently Figma MCP) is not written into each agent's MCP file. The ACC MCP server reaches it through `acc_search_tool` and `acc_call_tool`. Each call starts the server, asks, then closes it. Details are on the MCP page.

## The `.acc/` folder and symlinks

Description: for a repo with `delivery: local`, `acc sync` writes what ACC owns into `.acc/` (excluded from git through `.git/info/exclude`) and then creates symlinks for each tool: `.acc/rules/<id>.md` is linked from `.cursor/rules/acc/<id>.mdc`, `.kiro/steering/acc-<id>.md` and `.claude/rules/acc/<id>.md`; `.acc/skills/` is linked from `.kiro/skills`, `.claude/skills` and `.agents/skills`. `.acc/manifest.json` records which paths are links and which are copies. If a link cannot be created (Windows without privilege, `EPERM`) or `defaults.link: copy` is set, ACC writes copies and tracks their hash.

- **Where to open:** None (there is no dedicated page). The result shows in the drift state of [Workspaces](/workspaces).
- **CLI / MCP:** `acc sync [repo]`, `acc status [repo]`, `acc restore [repo]`.
- **Settings:** `defaults.link` (`auto|copy`) and `defaults.delivery` (`local|commit`) in `acc.config.yaml`.
- **Limits:** with `delivery: commit` no links are created, and the files are real files to commit. MCP files, hooks, `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.local.md` and `.codex/config.toml` are always real files. A file ACC wrote earlier is replaced by a link only when it has not been hand-edited. Otherwise ACC reports `kept-modified` and leaves it alone. Spec Kit keeps `.specify/` and `specs/` at the repo root.

## MCP servers

Description: the page shows the shared MCP config from `registry/mcp/servers.yaml`: server, transport, command or URL, environment variables (only in the form `${env:NAME}`), profile, receiving adapters and status. The default has only the `agent-control-center` server, which runs `acc mcp serve`. If `acc lint` has errors, a warning box lists them.

- **Where to open:** [Library › MCP servers](/library/mcp) (Wiring group).
- **CLI / MCP:** `acc mcp list` prints `<id> <command or url>` for each server in the registry. `acc mcp serve [--workspace <id>]` runs the server.
- **Settings:** `registry/mcp/servers.yaml`. How the entry is written for each agent is described on the MCP page.
- **Limits:** the page is view-only. The **Enabled** switch only changes on screen and is not saved. The **Preview sync** button has no action yet and the **Add server** button cannot be used yet. The `acc mcp sync` line shown on the page is not a real CLI command.

## Hooks

Description: the page shows the hooks in `registry/hooks/` (default `session-start.json`: event `sessionStart`, command `acc sync --quiet`), the standard events, each adapter's own event names and the drift state. The right panel shows which file of each adapter the hook goes to and the drift count. Hooks record the session and run sync at session start.

- **Where to open:** [Library › Hooks](/library/hooks) (Wiring group).
- **CLI / MCP:** `acc hooks install [ws...|--all] [--target t] [--scope workspace|user] [--kiro-agent name] [--dry-run]`, `acc hooks uninstall [ws...|--all] [--target t]`, `acc hooks status [--json]`, `acc hooks probe on|off`.
- **Settings:** `registry/hooks/*.json`. After upgrading the package, run `acc hooks install` again.
- **Limits:** the page is view-only and the **Enabled** switch is not saved. Codex needs you to trust the hook once in `/hooks` (trust is by hash). A Kiro command hook must not print to stdout on exit 0, because that output goes into the agent context.

## Architecture

Description: each registered workspace has an architecture diagram that Archify draws from the source code, plus an overview diagram (`overview.html`) with one node per repo. Click a node to open that repo's diagram, and use the Back button to return. The page has a list column on the left, a viewer on the right and a **Build all** button or a build button for each repo. A dependency edge between workspaces appears only when evidence is found in the dependencies. Otherwise the result says `none found`.

- **Where to open:** [Library › Architecture](/library/archify) (Wiring group). Pick a repo with `?repo=<id>`.
- **CLI / MCP:** `acc archify build [--workspace <id>]`. There is no MCP tool.
- **Settings:** files live in `<ACC_HOME>/archify/repos/` (`overview.html`, `repo-<id>.html`, working folder `<id>/`). Archify runs with `ARCHIFY_UPDATE_CHECK_DISABLED=1` and `ARCHIFY_UPDATE_NOTICE_DISABLED=1`.
- **Limits:** ACC writes nothing into your repo. The build button on the web accepts requests only from the local machine. `--workspace` with an unknown id reports `Unknown workspace`. If one repo fails to build, the other repos still build, and the result reports `ok` or `failed` on each line.

## Versions

Description: the page tracks releases of the rule set (`rules@x.y.z`): the latest version (`rulesVersion` in `acc.config.yaml`), the number of workspaces and machines on the latest version, the number of rules, skills and prompts, the changelog (from git tags `rules@*`, newest first), the version distribution and a table of workspaces per machine.

- **Where to open:** [Library › Versions](/library/versions) (Release group).
- **CLI / MCP:** `acc release patch|minor|major`. MCP: `get_rules` and `get_skill` return `rulesVersion` in the result.
- **Settings:** `rulesVersion` in `acc.config.yaml`.
- **Limits:** `acc release` raises `rulesVersion`, adds an entry to `CHANGELOG.md`, then commits `chore: Release rules@<version>` and adds the tag `rules@<version>` if `.git` exists. The command refuses to run in the registry of an installed package (`node_modules` or the packaged registry). Run it in a clone or use `--registry <clone>`. The **New release** button cannot be used yet. The list of changes for each version comes from the titles of commits that touch `registry/`, sorted into `added`, `changed` and `removed` by the first word of the title.

## Create a new rule, skill or agent

Description: three commands create the file skeleton and run lint right away.

- **Where to open:** None (CLI only).
- **CLI / MCP:** `acc rule new <id>` creates `registry/rules/base/<id>.md` (`activation: manual`, `priority: 50`). `acc skill new <id>` creates `registry/skills/<id>/SKILL.md` (`invocation: manual`). `acc agent new <id>` creates `registry/agents/<id>.md` (`tools: [read]`).
- **Settings:** `--registry <dir>`, `ACC_REGISTRY` or `ACC_ROOT` choose the registry that receives the file.
- **Limits:** `id` must be kebab-case. The command refuses to overwrite an existing file. It prints `created <path>` and then `ok registry`. If lint fails, it prints the errors and exits with code 1.

## Not yet available

- Creating or editing rules, skills, prompts and agents from the UI: the buttons **New rule**, **New prompt**, **Edit prompt** and **New agent** are labelled `later` or `Coming later` (design in `docs/design`).
- Adding MCP servers and previewing sync from the UI: the **Add server** button cannot be used yet, **Preview sync** has no action, and `acc mcp sync` does not exist in the CLI (it is shown on the MCP page).
- Writing agent profiles to each adapter's files (`.kiro/agents/<name>.json`, `.claude/agents/<name>.md`, the roles section in `AGENTS.md`): the support table on the Agents page describes the plan, and no adapter does it yet.
- Creating a release from the UI: the **New release** button cannot be used yet, use `acc release`.
- Saved on/off switches for MCP servers and hooks: for now they only change on screen.
- Counting prompt runs: the `0 runs` column is fixed text.
- `acc tools install <id> --yes` and `acc workspace add` (in the original design): the CLI has no `--yes` for `install` and no `workspace add` command (use `acc sync` with `--tools` and `--skip-tools`).
