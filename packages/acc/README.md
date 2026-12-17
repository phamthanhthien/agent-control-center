# @ptthien/acc

Agent Control Center (ACC) is a local dashboard, CLI and MCP server that keeps your AI coding agents on the same
rules, skills, MCP servers, sessions, long-term memory, agents, Spec Kit and session handoff — across Cursor, Kiro,
Claude Code, Codex, Hermes and `AGENTS.md`.

## Requirements

Node.js 22.16 or newer (needs SQLite with FTS5).

## Install

```sh
npm i -g @ptthien/acc
```

Install globally so `acc` stays on your PATH with a stable install folder. `npx` writes MCP and hook paths into the
npx cache, which npm can clear — then those stop working.

## Quick start

```sh
acc init
acc sync .
acc hooks install
acc dashboard
```

`acc init` lets you pick which AI tools to set up; only tools installed on the machine are selected by default.
`acc sync` writes rules and MCP config into the repo. `acc hooks install` wires session recording. `acc dashboard`
opens http://127.0.0.1:3456. After upgrading the package, run `acc hooks install` again.

## Bring your history

Register each repo first, then import chats and memories:

```sh
acc sync ~/path/to/repo
acc sessions import --from all --since 90d --extract
acc memory import --from-repo --yes
```

Add `--dry-run` to `acc sessions import` to preview counts without writing. Move memory between machines with:

```sh
acc memory export --all --output mem.json
acc memory import mem.json --yes
```

## Docs and help

- Full docs: open **Docs** in the dashboard, or
  [docs/features/en/](https://github.com/phamthanhthien/agent-control-center/tree/main/docs/features/en)
- [Troubleshooting](https://github.com/phamthanhthien/agent-control-center/blob/main/docs/features/en/troubleshooting.md)
- [CHANGELOG](https://github.com/phamthanhthien/agent-control-center/blob/main/CHANGELOG.md)
- [Issues](https://github.com/phamthanhthien/agent-control-center/issues)

## Contributing

See [CONTRIBUTING.md](https://github.com/phamthanhthien/agent-control-center/blob/main/CONTRIBUTING.md) on GitHub.

License: MIT.
