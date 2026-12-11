---
title: Spec Kit
order: 10
icon: layers
summary: Install and track Spec Kit in each repo, view the flow of a spec with a switch for each step, assign agents and chat right on the spec.
---

# Spec Kit

ACC does not replace Spec Kit. Spec Kit owns `.specify/` and `specs/` in the repo. ACC installs the preset and extensions, reads progress from files, and keeps its own configuration layer (step switches, assigned agents) in `~/.acc/acc.db`. ACC does not write to `.specify/` or `specs/` when you change a switch or assign an agent.

## Preset

Description: the Spec Kit overview page across all workspaces. Four cards at the top: the `specify` CLI version, the preset, the number of integrations in use, and the number of workspaces that have a constitution. Below are the **Integrations per workspace** table (integration, preset, files), the **Constitution** table (version, last edit, status `present`, `behind` or `none`) and the **Specs in progress** table (workspace, spec, phase dots, task progress, agent, last update). The spec name links to the detail page. The **Re-check** button reads the data again. The **Update preset** button asks for confirmation, then runs `acc speckit install` for every workspace that has Spec Kit installed.

- **Where to open:** [Library › Preset](/library/speckit/preset) (Library menu, Spec Kit group).
- **CLI / MCP:** `acc speckit status [repo] [--all]`, `acc speckit install [repo]`. MCP: `get_constitution`.
- **Settings:** the preset lives in `registry/speckit/preset/` (`preset.yml` with id `acc-constitution`, `constitution-template.md`). The `specify` version pinned in `registry/tools/speckit.yaml` is `1.4.6`.
- **Limits:** if `specify` is missing, the page and the commands print install instructions (`uv tool install specify-cli`) and do not install it themselves. Spec Kit files such as `.specify/` are currently external files: ACC does not record them and does not count them as drift. The Agent column is the agent assigned to the whole flow. If none is assigned, it is the tool of the latest session linked to the spec.

## Extensions

Description: the list of extensions ACC ships, one per subfolder of `registry/speckit/extensions/`. Currently there is `security-review`. Each row shows the name (taken from the H1 title of `extension.md`), the id and the files.

- **Where to open:** [Library › Extensions](/library/speckit/extensions).
- **CLI / MCP:** `acc speckit install [repo]` adds the `security-review` extension to the repo with `specify extension add --dev`.
- **Settings:** add a folder under `registry/speckit/extensions/`.
- **Limits:** the page lists only the extensions in the ACC registry, not the extensions installed in the repo. `acc speckit install` currently installs only `security-review`. Extensions installed in the repo appear only on the spec page, read from `.specify/extensions.yml`.

## Phases of a spec

Description: ACC derives the phase from the files in `specs/<feature>/`. There are 7 phases: `specify`, `clarify`, `plan`, `tasks`, `implement`, `converge`, `done`. The rule: the furthest phase whose condition is true wins. Having `spec.md` means `specify`, and it is `clarify` when `spec.md` has a Clarifications section. Having `plan.md` means `plan`. Having `tasks.md` means `tasks`. Having a ticked task (`- [x]`) means `implement`. Having a `## Phase N: Convergence` section means `converge`. All tasks ticked, a Convergence section present and no tasks added in the last section means `done`. All ticked but no Convergence section is still `implement`. A folder with no Spec Kit file is not counted as a spec. The `done` phase is the state of the whole spec, not a step with a switch.

- **Where to open:** the phase column in [Library › Preset](/library/speckit/preset), with dots `done`, `running`, `not started`. The `clarify skipped` label appears when the spec has passed clarify but `spec.md` has no Clarifications section.
- **CLI / MCP:** `acc workflow status [workspace] [--json]`. MCP: `workflow_status`.
- **Settings:** none.
- **Limits:** only the `- [ ]` and `- [x]` task lines of `tasks.md` are counted, and code blocks are ignored. `clarify skipped` is only a note. ACC does not turn off the clarify step by itself. Subfolders of `specs/` that start with a dot are ignored. The Kiro `.kiro/specs/` folder is not a Spec Kit spec.

## Spec detail page

Description: the screen for one spec, with the flow on the left and the chat panel on the right. The top shows the spec name (H1 of `spec.md`), the phase, the `done / total` task bar, the **Flow agent** selector and the step bar. Below are the six core steps in a fixed order: `specify`, `clarify`, `plan`, `tasks`, `implement`, `converge`. You cannot drag them to reorder. Around each step are the extensions attached before (`before_<step>`) and after (`after_<step>`), taken from `.specify/extensions.yml`, with the Spec Kit `enabled` and `optional` status (read-only). If the workspace has its own workflow (not the bundled `speckit` one) with steps beyond the six core steps, those steps appear at their position in the workflow file. A step that matches a hook appears only once. A gate (`type: gate`) appears as an approval-needed label and has no switch. Each step shows its file status (`done`, `running`, `not started`) and the agent that did it. The **Next** line shows the next required step: the first enabled step that is not finished.

- **Where to open:** `/library/speckit/specs/<workspace>/<feature>`, opened from the spec name in [Library › Preset](/library/speckit/preset) or from the **Flow** button in the workspace's Spec Kit tab.
- **CLI / MCP:** `acc workflow status [workspace] [--json]` for phase and tasks. MCP: `workflow_status`. There is no command for the switches or assigned agents.
- **Settings:** data is stored in `acc.db` (tables `speckit_flow_defaults`, `speckit_flow_overrides`, `speckit_flow_assignments`). Selectable agents: `kiro`, `cursor`, `claude`, `codex`, `hermes` (Hermes Agent, listed only when the hermes target is enabled, with an "untested" badge).
- **Limits:** the page returns 404 if the workspace is not registered or the `specs/<feature>` folder does not exist. The feature name may contain only letters, digits, `.`, `_`, `-` and is at most 120 characters. Changes are written only to `acc.db` and are accepted only from the local machine. ACC does not run Spec Kit steps by itself.

## Step switches for a spec

Description: each core step, extension and workflow step has an on/off switch for this spec only. The effective value is the spec's own choice. If there is none, it is the default in Settings. If nothing is saved, it is on. Each row shows the source of the value (default or this spec) and has a reset button that returns it to the default (it deletes the spec's own choice). A step that is off does not count toward progress and is not included in the context sent to the agent in chat.

- **Where to open:** [Library › Preset](/library/speckit/preset), choose a spec, then use the switch on each step row.
- **CLI / MCP:** none.
- **Settings:** the shared defaults are in [Library › Spec Kit › Defaults](/library/speckit/defaults). Storage keys: the core step name, `hook:<before|after>:<step>:<extension>:<command>`, `workflow:<workflow>:<step>`.
- **Limits:** a switch is only an ACC choice. Turning it off does not edit `.specify/extensions.yml` and does not block Spec Kit commands. The command still runs if you call it. Changing the default in Settings does not change a spec that already has its own choice. A gate has no switch.

## Agent assignment and agent that did the work

Description: two separate concepts. **Assigned** is the agent you choose for the whole flow (the **Flow agent** selector) or for a single step. A step with its own assignment uses it. Otherwise it inherits the flow's assignment. If neither exists, it shows `not assigned`. Assigning does not run the agent. **Did the work** is the tool ACC observed from sessions. A session belongs to a spec when the session's `spec_feature` matches the feature or the session edited a file under `specs/<feature>/`. The step is inferred from the file: `spec.md` is `specify` (and `clarify` if it has a Clarifications section), `plan.md`, `research.md`, `data-model.md`, `quickstart.md` and `contracts/` are `plan`, `tasks.md` is `tasks` (and `converge` if it has a Convergence section). Editing code outside `specs/` counts as `implement` only when the spec has reached `implement` or later. A session that cannot be placed in any step counts only for the whole flow.

- **Where to open:** the spec detail page, the **Flow agent** selector and the agent selector on each step. The **Seen on this spec** section lists the observed tools.
- **CLI / MCP:** none.
- **Settings:** assignments are stored in `acc.db` (table `speckit_flow_assignments`). An empty key means the whole flow.
- **Limits:** choosing an agent changes nothing in the repo.

## Chat on a spec

Description: the right column of the spec page is an agent chat panel that runs over ACP. It uses the same chat component as the Console page (start a session, send a message, cancel a turn, approve a request, stop). Choose an agent (by default the agent assigned to the whole flow, if any), then **Start session**. The first message carries context built by ACC: workspace, feature, phase, tasks, next step, each step's on/off state and the source of the value, extensions and Spec Kit status, observed and assigned agents, and an instruction not to edit `.specify/` or `specs/` just because of ACC configuration. This message appears in the chat so you can see what the agent was told.

- **Where to open:** the right column of `/library/speckit/specs/<workspace>/<feature>`. An open session adds `?session=<id>` to the URL.
- **CLI / MCP:** `acc run <kiro|cursor> "<prompt>" [--workspace <path>]` runs an ACP agent from the terminal, without spec context. `acc experimental acp on|off|status`.
- **Settings:** requires `experimental.acp` to be on in [Settings › Display](/settings/display) or with `acc experimental acp on`, then reload the page. When it is off, the chat panel shows only instructions to turn it on.
- **Limits:** the context lists at most 60 flow nodes, and the rest is written as `... N more`. A switch does not stop the agent from running Spec Kit commands.

## Spec Kit tab of a workspace

Description: the tab lists the features in a repo's `specs/`. Each row has the feature id, the phase, the `clarify skipped` label if it applies, the agent (assigned to the flow, or the tool of the latest session linked to the spec), a progress bar, the task count, a **Flow** link to the detail page and a link to the feature's sessions. Under each row are at most 5 sessions linked to the feature, and the rest is written as `+N more`.

- **Where to open:** [Workspaces](/workspaces), open a repo, then the **Spec Kit** tab.
- **CLI / MCP:** `acc workflow status [workspace]`. MCP: `workflow_status`.
- **Settings:** none.
- **Limits:** a repo with no Spec Kit feature shows `No Spec Kit features found in this repo.` Progress is read directly from disk when the page opens.

## Spec Kit flow in Settings

Description: the default on/off of the six core steps, applied to every spec that has no choice of its own. Each step has a short description line and a switch. The initial default is on. A spec that made its own choice keeps it when you change the default.

- **Where to open:** [Library › Spec Kit › Defaults](/library/speckit/defaults) (Library, Spec Kit item, Defaults tab).
- **CLI / MCP:** none.
- **Settings:** the `speckit_flow_defaults` table in `acc.db`. No extension is listed here: extensions default to on and can be turned off only per spec.
- **Limits:** the default belongs to ACC only. It is not written to Spec Kit, `.specify/` or `specs/`. Only requests from the local machine are accepted.

## Install and check Spec Kit

Description: `acc speckit status` prints the `specify` version, the preset path and the list of preset files. Then, for the selected repo (the current folder by default, or `--all` for every workspace), it indexes the Spec Kit skills into `acc.db` and prints the number of integrations and the number of skills by source. `acc speckit install [repo]` runs `specify init --here --force --non-interactive --ignore-agent-tools --integration generic --integration-options=--commands-dir .specify/commands/` (only when `.specify/integration.json` does not exist), then `specify preset add --dev <preset> --priority 10` and `specify extension add --dev <extension>`.

- **Where to open:** the **Update preset** and **Re-check** buttons in [Library › Preset](/library/speckit/preset). The Spec Kit switch is in [Library › Tools](/library/tools).
- **CLI / MCP:** `acc speckit status [repo] [--all]`, `acc speckit install [repo]`, `acc tools enable speckit --workspace <id>`. Spec Kit skills are served through MCP `get_skill`, `list_prompts`.
- **Settings:** the `speckit` tool in `registry/tools/speckit.yaml` (off by default, needs `uv`, `SPECIFY_TELEMETRY=0`).
- **Limits:** the commands run only in folders ACC manages (registered workspaces). Each `specify` command has a 120-second limit. If Spec Kit already has its own integration in the repo, ACC leaves it as is, and `acc sync` copies skills to the Spec Kit tools that are not installed yet. Running `acc speckit status` writes the index to `acc.db`, not to the repo.

## Flow status through CLI and MCP

Description: `acc workflow status [workspace] [--json]` lists the Spec Kit features of a workspace: id, phase, task count and name. Without a workspace name, it uses the workspace that contains the current folder. If there is none, it lists every registered workspace. The MCP tool `workflow_status` returns `workspace`, `branch`, `current` (the feature the git branch name points to, compared with the part after the last `/` of the branch name) and `features` (`featureId`, `name`, `stage`, `tasksDone`, `tasksTotal`, `updatedAt`).

- **Where to open:** none (CLI and MCP).
- **CLI / MCP:** `acc workflow status [workspace] [--json]`, MCP `workflow_status`, MCP `get_workflow`.
- **Settings:** none.
- **Limits:** read-only. `get_workflow` returns the general steps `plan`, `implement`, `review`, `finalize` and a list of skills, not the Spec Kit flow of a spec. When ACC is off for the repo (the handoff switch), `workflow_status` returns an empty list.

## Constitution

Description: ACC ships one shared constitution template (`registry/speckit/preset/constitution-template.md`), installed into the repo through the `acc-constitution` preset. The Constitution table on the Preset page compares the version in each repo's `.specify/memory/constitution.md` with the newest version found.

- **Where to open:** the **Constitution** table in [Library › Preset](/library/speckit/preset).
- **CLI / MCP:** MCP `get_constitution` returns the template's `path` and `body`. The resource `acc://constitution` returns the same content as markdown.
- **Settings:** none.
- **Limits:** if the template is missing, `get_constitution` returns the error `constitution template is missing`. The status `behind` means the version is lower than the newest one across the repos, not compared with the ACC template. `acc lint` warns about a rule that duplicates the repo's constitution.

## Not yet available

- The `speckit.*` keys in `acc.config.yaml` (`specsDelivery`, `constitution: shared`, `allowRepoOverride`, `constitutionSync`, `kiroSpecs`): no code reads them, and the schema leaves `speckit` as `unknown`. Source: `acc.config.yaml`.
