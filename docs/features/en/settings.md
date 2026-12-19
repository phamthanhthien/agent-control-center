---
title: Settings
order: 11
icon: settings
summary: Every page under Settings in the dashboard: Health, AI tools, Machines, Onboarding, Display, Privacy, Memory, Spec Kit flow, Context budget, Paths & database and About.
---

# Settings

Settings groups the pages that configure and check ACC on this machine. The sub-menu has four groups: **Health** on its own; **Setup** (AI tools, Machines, Onboarding); **Preferences** (Display, Privacy, Memory, Spec Kit flow, Context budget); **System** (Paths & database, About). Write actions only accept requests from `127.0.0.1`. The deeper explanation of memory is in [Long-term memory](./memory.md).

## Health

Description: runs the same checks as `acc doctor` and shows each line with the level `ok`, `warn` or `fail`. It also has four counters: **Workspaces**, **Sessions today**, **MCP calls today** (from the `mcp_calls` table), **Open drift**.

- **Where to open:** [Settings → Health](/settings/health). The **Settings** button in the main menu also opens this page.
- **CLI / MCP:** `acc doctor`, `acc lint`.
- **Settings:** none. The **Run doctor** button reruns the checks and refreshes the page. It does not fix anything.
- **Limits:** the page runs doctor each time it opens. A line that does not match the form `ok|warn|fail <text>` is kept as a warning. The counters are numbers from the database. Without a database they are 0.

## AI tools

Description: each adapter (Cursor, Kiro, AGENTS.md, Claude Code, Codex and custom adapters) is a card with an on/off switch, attribute cards, the number of workspaces, the number of files and a state of **Synced**, **Drift** or **Disabled**. Below is a **Target × Workspace** table showing which adapter each repo uses (`ok`, the number of drifted files, the number of files `skipped` because git already tracks them, or `off`).

- **Where to open:** [Settings → AI tools](/settings/ai-tools).
- **CLI / MCP:** `acc target list`, `acc target enable <id>`, `acc target disable <id>`, `acc sync [repo]`.
- **Settings:** the card switch writes that adapter's `enabled` into `targets` in `acc.config.yaml` (exactly the one `acc.config.yaml` that ACC is using). Turning off an adapter that is on asks for confirmation. The change takes effect on the real files only after the next `acc sync`.
- **Limits:** the **Add adapter** button (a dialog with the sources Built-in, Local file, npm), the **Remove** button of a custom adapter and the **Configure** button are only a mock-up for now and run no command. `acc target add` and `acc target remove` are written in the spec, but the CLI currently has only `list`, `enable`, `disable`.

## Machines

Description: a read-only list of the machines that share this registry. Each machine is a card: operating system, machine id, `acc` and Node versions, latest rule version, time first seen, last sync or last seen, number of open drifted files and a label **Online** (this machine) or **Behind rules@x** (a machine behind on rule version). The **Workspaces per machine** table lists repo, path, rule version, state, last sync and drift count.

- **Where to open:** [Settings → Machines](/settings/machines). In the table, click a repo name to open the repo page in [Workspaces](/workspaces).
- **CLI / MCP:** `acc init` (registers the machine), `acc sync`, `acc status [repo]`.
- **Settings:** none. Machines are detected automatically when `acc init` runs (hostname, OS, machine id). The **Add machine** button is locked and says "Not available".
- **Limits:** the dashboard only shows what each machine reported at its last sync. It cannot reach a machine that is off. Run `acc sync` on that machine itself. A machine with no sync yet has no row in the table.

## Homes

Description: the home repos added on this machine (see [Home repo](./workspaces.md)). Each card shows the home id and title, its folder, its git remote, branch or tag and the commit last applied (for a clone), what it holds (rules, skills, prompts, role presets, project rules, workspace manifests, teams and memory files) and the workspaces that use it, each with the manifest it matched, how it matched (git remote, folder name or attached by hand) and how many fields differ from the manifest. **Add home** takes a git URL or a folder path and an optional branch or tag, shows what the home holds and which rules apply on every prompt, and adds it only after you confirm. **Check for updates** fetches a cloned home and says whether new commits are waiting; **Pull** then lists the new commits and the changed files and fast-forwards after you confirm. **Remove** forgets the home and can also delete a clone that ACC made. Every dialog shows the `acc home` command that does the same.

- **Where to open:** [Settings → Homes](/settings/homes). In a card, click a workspace name to open the repo page in [Workspaces](/workspaces).
- **CLI / MCP:** `acc home add`, `acc home list`, `acc home pull`, `acc home remove`, `acc home status`, `acc home reset` (see [CLI](./cli.md)). The page needs the local server (`acc server start`).
- **Settings:** the `homes:` list in `~/.acc/machine.yaml`, written by Add home and Remove. Clones live in `<ACC_HOME>/home/<id>/`.
- **Limits:** the page lists homes from files and never calls git on load, so a waiting pull shows only after **Check for updates**, which runs `git fetch`. A pull that cannot fast-forward (local edits in the clone, a rewritten history, a new `registry/hooks`, `registry/mcp` or `registry/tools` folder, a broken `acc.home.yaml`) is shown with the reason and left alone. Pull applies the commit you reviewed: if the remote moved since, it asks you to review again. Add home applies the commit it showed for a git URL in the same way. A local folder is read as it is on disk, has nothing to pull, and is never deleted by Remove. Memories a home added stay after Remove.

## Onboarding

Description: a six-step wizard for the first run: **Machine**, **Tools** (tools found on the machine), **Registry**, **First workspace**, **Targets**, **Finish**. The **CLI equivalent** box shows the commands that match the current choices, with a copy button.

- **Where to open:** [Settings → Onboarding](/settings/onboarding).
- **CLI / MCP:** `acc init [--no-user]`, `acc init --registry <path>`, `acc target enable <ids> --workspace <id>`, `acc sync <id> --dry-run`, `acc sync <id>`.
- **Settings:** the choices for registry, repo, profile, delivery (`local` or `commit`), content mode (`hybrid` or `files`), targets and **Run a dry-run sync first** are only used to build the sample CLI box. Only the **Initialise and open Overview** button writes anything.
- **Limits:** the last button runs exactly `acc init` (creating `~/.acc/machine.yaml`, `~/.acc/acc.db` and the user-level MCP entry) in the folder where the dashboard runs. It does not apply the registry path, repo or targets you chose in the earlier steps. Add a repo with the **Add workspace** dialog in [Workspaces](/workspaces). The **Browse…** button is locked because a browser cannot open a folder picker, so type the path. The Tools step only detects and installs nothing.

## Display

Description: preferences for the interface in this browser, with five controls and one more that appears when the experimental switch is on.

| Control | Values | Effect |
| --- | --- | --- |
| **Theme** | **System** (default), **Light**, **Dark** | System follows the operating system. |
| **Language** | **Tiếng Việt**, **English** | Applies to the sidebar, the top bar and the translated pages. |
| **Density** | **Default**, **Compact** | Table rows of 40 px or 32 px, with a preview row. |
| **Redact names** | on or off | Hides the names and paths of workspaces, repos and machines, and the content of memory entries. Turn it on before taking a screenshot. |
| **Run agents from the dashboard** (label **experimental**) | on or off | Turns on the `experimental.acp` flag: the Agents page for chatting with Kiro or Cursor through the Agent Client Protocol, the badge for approving risky actions and the `acc run` command. |
| **Agents running at once** (shown when the switch above is on) | whole number, 1 to 20 | The most agent processes ACC runs together, all sessions and child sessions counted. A child session that would go over it is refused. Default 6. |

- **Where to open:** [Settings → Display](/settings/display).
- **CLI / MCP:** `acc experimental acp on|off|status`, `acc run <kiro|cursor> "<prompt>" [--workspace <path>]`.
- **Settings:** Theme, Language, Density and Redact are stored in the browser's `localStorage` (`acc-theme`, `acc-lang`, `acc-density`, `acc-redact`). They write nothing to the machine or the database, and each browser has its own values. The `experimental.acp` switch writes to `~/.acc/machine.yaml` (`experimental.acp`), off by default; the limit on agents writes `experimental.acpMaxHosts` next to it.
- **Limits:** the `experimental.acp` switch needs `acc init` to have run. Turning it off only hides the Agents page and the badge. Running sessions are not stopped. Sessions run through ACC are recorded in [Sessions](/sessions).

## Motion

Description: the collapsible sections and controls of the dashboard have animations (the animate-ui library). Collapsible items slide in height and fade: **Events (for debugging)** and the timeline turns on the session detail, the Sessions health card, the groups in the Spec Kit flow, the **What the agent is told first** box of the chat next to the spec, and the Add and Import/Export boxes of the Memory page. Switches, select boxes, radio buttons, progress bars and button groups (Segmented) also have motion. The **Events (for debugging)** table draws only the first 200 rows, and the **Show all** button shows the rest.

- **Where to open:** Every page of the dashboard.
- **CLI / MCP:** None.
- **Settings:** No dedicated switch. The animations respect the operating system's `prefers-reduced-motion`.
- **Limits:** the debug event table is limited to the first 200 rows until you click **Show all**, so a session with thousands of events does not freeze the page.

## Privacy

Description: three blocks that control what ACC records on this machine. Nothing leaves the machine.

| Block | Effect |
| --- | --- |
| **Telemetry** | The real machine switch: creates or deletes `<ACC_HOME>/telemetry.on` (see Limits). |
| **Session content** | A per-repo switch for recording prompts, replies, tool input and output, and code changes. Secrets are masked before writing. Content is deleted automatically after 30 days. Each row shows the number of sessions, the number of records and the size. |
| **Session handoff** | A global switch and per-repo switches. **Keep handoffs**: when off, it stops creating new handoffs and deletes the saved ones. **Print the handoff into new sessions**: when off, the agent sees the handoff only when it calls `resume_context`. See [Handoff](./handoff.md). |

- **Where to open:** [Settings → Privacy](/settings/privacy).
- **CLI / MCP:** `acc telemetry on|off`, `acc content on|off [--workspace <id>]`, `acc content status [--json]`, `acc content purge [--workspace <id>] [--before <date>] [--yes]`, `acc handoff on|off|inject on|inject off [--workspace <id> | --all]`.
- **Settings:** the **Session content** switch writes the repo's content state into `acc.db` and refreshes the list of content-recording folders. The **Session handoff** switch writes into `acc.db`. Turning the global switch on means "back to default" (`inherit`), not "on for every repo". Under the **Session content** block are the path of the content folder and the command `acc content purge --workspace <id> --yes` to copy. The **Telemetry** switch stores `acc-telemetry` in `localStorage`.
- **Limits:** the **Telemetry** switch on this page is the same as `acc telemetry on|off`: it creates or deletes `<ACC_HOME>/telemetry.on`, the file the hooks and the MCP server read before recording. The page reads the real state on load. Turning content off only stops recording from now on. Saved content stays until the 30 days pass or you run `acc content purge`. Recording the handoff is on by default and needs ACC's hook. Injecting it into new sessions (`inject`) is off by default (`defaults.inject: off`); a repo switch or the global switch turns it on.

## Memory

Description: how ACC turns sessions into memory. The page has these blocks: **Memory status** (the same figures as `acc memory doctor`), **LLM extraction** (the CLI that reads sessions, the number of calls per tool per day, auto review, the review limit, **Only inject confirmed memories**, today's usage and a link to the pending items in the **To review** tab), the **Per repo** table, the **Hybrid search** card, the **Session-start block** card (total size, handoff, profile, memory per repo), **Imported sessions in unknown folders** and **Extraction log**.

- **Where to open:** [Memory → Settings](/memory/settings).
- **CLI / MCP:** `acc memory doctor`, `acc memory llm kiro|cursor|off [--repo <id> | --all]`, `acc memory auto-review off|tag|apply|inherit [--repo <id> | --all] [--limit n]`, `acc memory confirmed-only on|off`, `acc memory on|off`, `acc memory vectors on|off|status`, `acc memory unassigned`, `acc memory runs`. Details of each command: [Long-term memory](./memory.md).
- **Settings:** every control writes to the `memory_settings` table in `acc.db`: the `*` row for global, and a per-repo row for each repo. The call-count field takes an integer from 0 to 500. The **Same as all repos** row in the Per repo table deletes the repo's own value.
- **Limits:** the daily extraction limit can only be changed here, with no CLI command. The **Session-start block** is empty if no repo has turned on `acc memory inject on`.

## Spec Kit flow

Description: default switches for the six core Spec Kit steps: `specify`, `clarify`, `plan`, `tasks`, `implement`, `converge`. The order is fixed. A spec can turn steps on or off on its own screen, and it keeps that choice when you change the defaults here.

- **Where to open:** [Library → Spec Kit → Defaults](/library/speckit/defaults).
- **CLI / MCP:** no matching switch. `acc speckit status [repo] [--all]` and `acc speckit install [repo]` do something else. `acc workflow status [workspace] [--json]` shows the state of specs.
- **Settings:** each switch writes the step's default `on` or `off` into `acc.db`. A step with nothing saved defaults to on.
- **Limits:** these are ACC defaults. They are not written into Spec Kit, `.specify/` or `specs/`. Extensions are on unless you turn them off on a given spec.

## Context budget

Description: The limits behind the bars and warnings of the **Context budget** tab of every workspace, in estimated tokens per agent: always-on rules (default 5,000), skill and rule descriptions (3,000), the total (15,000) and the most skills one bundle may give an agent (10). A bar turns to a warning from 80% of a limit and to red above it. A limit of 0 switches that check off. Click **Save limits**; **Back to defaults** removes the stored values.

- **Where to open:** [Insights › Budget](/insights/budget).
- **CLI / MCP:** `acc budget thresholds [--set rules=5000 --set total=15000] [--reset]`.
- **Settings:** The limits are stored in `acc.db` (table `context_budget_settings`) and apply to every workspace.
- **Limits:** A limit is a whole number from 0 to 10,000,000. Changing a limit recomputes the budgets the next time a workspace tab is opened.

## Paths & database

Description: a read-only page with information from `acc init`. The **Paths** block shows the database path (with size and WAL state), the registry path (label **Found** or **Not found**) and the registry content (number of rules, skills and prompts). The **MCP server** block shows the stdio type, the dashboard host and a locked HTTP port field.

- **Where to open:** [Settings → Paths & database](/settings/system). The **MCP & Hooks** link goes to [Library MCP](/library/mcp).
- **CLI / MCP:** `acc db path`, `acc db migrate`, `acc db backup [--with-content]`, `acc db reset [--yes]`, `acc init --registry <path>`, `acc mcp serve [--workspace <id>]`, `acc mcp list`.
- **Settings:** none. Change the path with `acc init --registry <path>` (there is a button to copy the command).
- **Limits:** MCP runs over stdio, started by each agent as a child process, and opens no port. The **HTTP port** field (3738) is locked and labelled **Later**: the HTTP transport is not part of Phase 1. The **Last call** line is fixed text, "No calls recorded", and reads no real data. The dashboard serves only on `127.0.0.1`.

## Config files

Description: the copies ACC keeps before it changes a config file outside `~/.acc` (the MCP files and hook files of your agents). The page lists each file with its number of copies, the time of the last copy and the last entry of the write log. **History** opens the copies of a file, newest first, and its write log (what ACC did, when, and whether a write was refused). **View diff** compares a copy with the file as it is now; values under keys such as `token`, `secret` or `password` are masked. **Restore** asks for confirmation, then puts the copy back. The confirmation shows the command it runs.

- **Where to open:** [Settings → Config files](/settings/config-files).
- **CLI / MCP:** `acc config backups [<path>] [--json] [--rescan]`, `acc config diff <path> [--id <id>]`, `acc config restore <path> [--id <id>] [--yes]`. Details: [Troubleshooting](./troubleshooting.md) and [Privacy](./privacy.md).
- **Settings:** none. The copies live in `<ACC_HOME>/backups` (folder mode `0700`, files `0600`). The write log is the `config_writes` table of `acc.db`; writes by the hook repair path are only in the copies.
- **Limits:** only files ACC holds a copy of appear, and a restore works only for those paths. A restore saves the current file first, so it can be undone, and then reports whether `acc sync --user --dry-run` would change the file again. A copy kept by the first version of ACC (before the index) is labelled **first copy** and has no original path unless it can be matched, so it appears only when its path is known. The dashboard needs the ACC server (`acc server start`).

## Role presets file (`roles.yaml`)

Description: Personal overrides of role presets live in `<ACC_HOME>/roles.yaml`, next to `acc.db` (default `~/.acc/roles.yaml`), never in a repo or in the registry. Keys: `schemaVersion: 1`; `tiers.<tool>.<fast|balanced|strong>` (model ids per tool, over the built-in ones); `roles.<name>` (a machine-layer override or a new role: `description`, `title`, `roleType`, `model`, `effort`, `readOnly`, `tools`, `disallowedTools`, `advisorModel`, `enabled`, `prompt`, `overrides.<tool>`); `workspaces.<id>.roles.<name>` (the same, for one workspace), `workspaces.<id>.export.claude-code` (`true` to write `.claude/agents/`) and `workspaces.<id>.only` (a subset of roles). Edit it by hand or with `acc agent set|unset|enable|disable`; those commands keep comments and write the file with mode `0600`.

- **Where to open:** No page. [Library › Agents](/library/agents) shows the registry side.
- **CLI / MCP:** `acc agent set|unset|enable|disable|list|show`, `acc doctor`, `acc lint`.
- **Settings:** `ACC_HOME` decides where the file is. Unknown keys such as `env` or `token` are rejected.
- **Limits:** A file that fails validation is ignored as a whole, not merged in part, and reported by `acc agent list`, `acc lint` and `acc doctor`. A missing file means no overrides.

## About

Description: a read-only page about the build and the machine. The **This machine** block: hostname, operating system, machine id, Node version, date first seen (at `acc init`). The **About** block: the `acc` CLI and web versions, the rule set (`rules@x.y.z`, with a link to [Versions](/library/versions)) and shortcuts (`⌘K` opens the palette, `g` then `o` goes to Overview, `?` shows the shortcuts).

- **Where to open:** [Settings → About](/settings/about).
- **CLI / MCP:** `acc --help`, `acc release patch|minor|major` (changes the rule set version).
- **Settings:** none.
- **Limits:** there is no way to enter a machine by hand. Other machines appear in [Machines](/settings/machines) after `acc init` runs there. The version is read from `package.json` in the folder where the dashboard runs, so it can be "—" if it runs from elsewhere.

## Not yet available

- Adding and removing adapters from the AI tools page (the **Add adapter** dialog, the **Remove** button, the **Configure** button) and the commands `acc target add` and `acc target remove`: the UI is only a mock-up and the CLI does not have them.
- Adding a machine by hand in Machines: the **Add machine** button is locked, and machines only enter through `acc init`.
- HTTP transport for MCP and the HTTP port field in Paths & database: the field is locked, and MCP has only stdio (Phase 1 note in the UI).
- The **Telemetry** switch in Privacy changes the flag of the whole machine, not a preference of one browser. Switching from the CLI (`acc telemetry on|off`) gives the same result.
- The Onboarding wizard does not yet apply the registry, repo and targets choices: the last button only runs `acc init`.
