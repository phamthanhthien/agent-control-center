---
title: Privacy and data on disk
order: 15
icon: shield
summary: What ACC stores in ~/.acc, the content switch, masking of secrets and names, backups, the workspace trash and what leaves the machine.
---

# Privacy and data on disk

ACC data lives on your machine, in `~/.acc`. There is no ACC server and no account. Session content (prompts, replies, tool output, diffs) is not sent anywhere.

## The `~/.acc` folder
The default data folder. Change it with the `ACC_HOME` variable. The `~/.acc` folder is created with mode `0700`. Database backups are set to mode `0600`.

| Path | Content |
| --- | --- |
| `acc.db` | SQLite database: workspaces, managed files, syncs, drift, sessions, memory, switches |
| `machine.yaml` | `machineId`, `accPath`, `telemetry`, `profiles`, `kiroCliAgent`, `experimental` |
| `roles.yaml` | Role presets: model, effort and read-only choices per role. It holds no session content and no secrets (a role defined there may carry its own prompt text), and never leaves the machine |
| `content/` | Session content, gzip-compressed, one folder per session (`content/<yyyy-mm>/<session-id>/content.ndjson.gz`) |
| `content-spool/`, `spool/` | Hook queues written temporarily before ingest |
| `backups/` | Previous config file contents and the `index.jsonl` metadata log |
| `content.json` | List of repos that record content, read by the hook |
| `bin/` | Hook script (`acc-hook.mjs`) and `acc-cli.json` (the recorded node and `acc.js`) |
| `models/` | The memory embedding model, downloaded when needed |
| `tools/<id>/` | Tools installed through `acc tools` |
| `secrets/` | Only when the system has no secret store: MCP server secrets as files with mode 600, or DPAPI cipher text (`<name>.dpapi`) on Windows. Never inside `acc.db` |
| `archify/` | Diagrams created by `acc archify build` |
| `trash/` | Deleted workspaces, kept for 30 days |
| `project/<workspace-id>/` | Rules specific to each repo |
| `telemetry.on`, `probe.on` | Flags for telemetry and probe |
| `mcp-repair.log` | Log of when the hook repairs the user-level MCP entry |

- **Where to open:** [Paths & database](/settings/system), the **Paths** section (read-only)
- **CLI / MCP:** `acc db path` prints the path of `acc.db`
- **Settings:** `ACC_HOME`
- **Limits:** The list above is the folders the code writes. Not every folder exists on every machine (for example `models/` exists only after semantic search is used)

## `acc.db` and `machine.yaml`
`acc.db` holds state. `machine.yaml` holds machine information and personal settings. `acc db migrate` applies migrations. `acc db reset` deletes `acc.db`, along with the rule and skill switches and their history.

- **Where to open:** [Paths & database](/settings/system) for the path and `acc.db` information; [About](/settings/about) for the machine
- **CLI / MCP:** `acc db path|migrate|backup [--with-content]|reset [--yes]`
- **Settings:** The `telemetry:` block in `machine.yaml` (`enabled`, `shell`, `retention.days`), the `profiles:` block for personal profiles
- **Limits:** `acc db reset` asks for confirmation, and `--yes` skips the question. Run `acc db backup` first

## Session content switch
Each repo has a switch for recording content. It is on by default (a repo with no row of its own is on). When off, ACC records only metadata from that point on. Content already saved stays until you delete it.

- **Where to open:** [Privacy](/settings/privacy), the **Session content** section
- **CLI / MCP:** `acc content on|off [--workspace <id>]`, `acc content status [--json]`
- **Settings:** The state is stored in the `workspace_content` table of `acc.db`
- **Limits:** Without `--workspace`, the command uses the workspace found from the current folder. If none is found, it reports `Pass --workspace <id>`. An id that does not exist reports `Unknown workspace`. `status` prints the number of sessions, the number of records, the size and the oldest date for each repo. The switch does not apply to chats you run through ACC itself (`acc run`, the Agents page): their content is always stored, because the chat page would be empty after a reload without it

## Delete session content (`acc content purge`)
Deletes stored content (prompts, replies, tool output, diffs). The session metadata stays. Content is also deleted automatically after 30 days (`CONTENT_RETENTION_DAYS`). The cleanup runs during ingest, once a day.

- **Where to open:** [Privacy](/settings/privacy) shows the command `acc content purge --workspace <id> --yes` with a copy button
- **CLI / MCP:** `acc content purge [--workspace <id>] [--before <date>] [--yes]`; `acc sessions prune [--all --yes]`
- **Settings:** `--before` takes a date such as `2026-11-01` or a full ISO timestamp
- **Limits:** Without `--yes`, the command only prints a warning and exits with an error code. Without `--workspace`, it deletes for every workspace. `acc sessions prune --all --yes` deletes all sessions, events, MCP calls and all content

## Masking secrets before writing
All content goes through a secret filter before it enters the spool or `content/`. Ingest filters again the parts it adds. Secrets are replaced with a tag of the form `[REDACTED:<kind>]`. The kinds it recognizes: private keys, JWTs, GitHub tokens, npm tokens, AWS keys, GCP keys, Slack tokens, Stripe keys, `sk-...` API keys, `Bearer` and `Basic`, passwords in connection strings, headers such as `Authorization` and `Cookie`, and values assigned to names like `password`, `token`, `secret`.

- **Where to open:** [Sessions](/sessions), the **What ACC stores** section in the session detail
- **CLI / MCP:** None
- **Settings:** None
- **Limits:** Each text field keeps at most 48,000 characters. The excess is cut and marked. Diffs are at most 200,000 characters. Never stored: `.env` files, `~/.ssh`, `~/.aws`, tokens or costs. The filter is pattern-based and does not guarantee it catches every secret

## MCP server secrets
A token or key that an MCP server needs is kept in the system secret store: the macOS Keychain, the Linux Secret Service or Windows DPAPI. When the system has none, ACC uses files with mode 600 in `<ACC_HOME>/secrets/` and `acc doctor` warns. Server configs hold only a `${secret:<name>}` reference. The value is read when the gateway starts the server and is passed to that process alone (its environment, or an HTTP header). It is replaced by `[secret:<name>]` in what the server returns, and it never goes into a repo file, `<ACC_HOME>/library/`, `registry/`, `acc.db`, a log, a prompt or session content. Tokens of an OAuth sign-in are kept the same way, as `oauth-<server>`.

- **Where to open:** In a terminal
- **CLI / MCP:** `acc secret set|list|rm <name>`, `acc gateway login <server>`, `acc doctor`; `acc install` of an MCP server moves its credentials into the store
- **Settings:** `ACC_SECRET_BACKEND=file|keychain|secret-service|dpapi` forces a backend
- **Limits:** A server that the agent starts itself (not behind the gateway) cannot ask ACC for a secret, so a file ACC keeps out of git (`delivery: local`) holds the value in plain text and `acc doctor` says so; a committed file keeps the reference. A value must be one line of at most 16,384 characters. Removing an installed server leaves its secrets in the store: run `acc secret rm <name>`. The Windows store is readable by your Windows user only, so a file copied to another account or machine cannot be decrypted
## Telemetry
Telemetry records agent sessions (through hooks) and MCP calls into `acc.db` on this machine. When it is off, the hooks and the MCP server record nothing new, so new sessions do not appear on the Sessions page. Drift events are the state of `acc sync` and are recorded whether the switch is on or off. Metadata is cleaned up after 180 days by default.

- **Where to open:** [Privacy](/settings/privacy) has a **Telemetry** switch, and it is the real machine switch: turning it on or off creates or deletes `~/.acc/telemetry.on`, the same as `acc telemetry on|off`. The page reads that state on load, so a change made from the CLI shows after a refresh. It is off until `acc hooks install` or `acc telemetry on` turns it on
- **CLI / MCP:** `acc telemetry on|off` (`acc telemetry status`, or no argument, prints the state), `acc hooks probe on|off`
- **Settings:** `telemetry.retention.days` and `telemetry.shell` (`off`, `program`, `program+sub`; default `program+sub`) in `machine.yaml`. The real flag is the file `~/.acc/telemetry.on`, created and deleted by `acc telemetry on|off`
- **Limits:** Nothing leaves the machine. `acc hooks probe on` expires by itself after 24 hours. Sessions imported with `acc sessions import` count retention from the time of import, not from when they happened

## Redact names
Masks the names and paths of workspaces, repos and machines in the UI. Use it before sharing a screenshot. Session content is also hidden when it is on.

- **Where to open:** [Display](/settings/display), the **Redact names** section
- **CLI / MCP:** None
- **Settings:** Stored in the browser's `localStorage` (key `acc-redact`)
- **Limits:** It masks the UI only and does not change data on disk. It applies per browser

## Backups
`acc db backup` copies `acc.db` to `acc.db.<timestamp>.bak` next to the original, with mode `0600`. Session content is not copied by default. Add `--with-content` to copy the `content/` folder to `<copy>.content`.

- **Where to open:** None
- **CLI / MCP:** `acc db backup [--with-content]`
- **Settings:** None
- **Limits:** To restore the database, copy the `.bak` file back to `acc.db` while all ACC processes are stopped. Run `acc init` to create the database if it is missing

## Config file backups

Before replacing an existing config file outside `ACC_HOME`, ACC saves its previous contents to `<ACC_HOME>/backups/<yyyy-mm-dd>/<id>-<filename>`. This includes hook repairs at session start. The folders use mode `0700` and the copies and index use mode `0600` on systems with Unix permissions. The copies can contain tokens from your config.

- **Where to open:** In a terminal
- **CLI / MCP:** `acc config backups [<path>] [--json] [--rescan]`, `acc config diff <path> [--id <id>]`, `acc config restore <path> [--id <id>] [--yes]`
- **Settings:** `ACC_HOME` controls where the copies and `index.jsonl` are stored
- **Limits:** Daily ingest keeps the newest 10 copies per path and every copy younger than 30 days. ACC reuses the latest backup if its bytes match. Legacy copies stay as generation 0

## Workspace trash (30 days)
`acc workspace delete` removes the files ACC wrote into the repo, removes the repo from the hook files, then moves the repo's sessions, memory, sync history, drift, switches and handoff out of `acc.db` into `trash/<id>@<timestamp>.db`. After 30 days the entry is deleted for good. Until then it can be undone.

- **Where to open:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc workspace delete <id> --yes`, `acc workspace undelete <id>`, `acc workspace deleted`, `acc workspace disable|enable <id>`
- **Settings:** None
- **Limits:** Without `--yes`, the command only describes what it would do. After `undelete`, run `acc sync <repo>` to write the files again. `disable` only stops sync and the files stay

## What leaves the machine
No ACC data is sent to an ACC server, because no such server exists. The dashboard listens only on `127.0.0.1`, and write actions reject requests to other hosts. Anything that uses the network is something you start yourself.

- **Where to open:** [Privacy](/settings/privacy)
- **CLI / MCP:** `acc memory review` runs through an agent CLI you already use; `acc run <kiro|cursor|claude|codex|hermes> "<prompt>"` runs an agent (needs `experimental.acp`); `acc tools install <id>` downloads a tool at its pinned version, with the tool's telemetry turned off
- **Settings:** `acc experimental acp on|off|status`
- **Limits:** The agents you use (Cursor, Kiro, Claude Code, Codex) send data on their own, under their own policies. ACC does not control that. The embedding model is downloaded to `~/.acc/models` the first time it is used
