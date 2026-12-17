# @ptthien/acc

Agent Control Center CLI. It ships the registry (`pack/`) and renders it into Cursor, Kiro, Claude Code, Codex and `AGENTS.md`.

Needs Node.js 22.16 or newer. The package is published on npmjs.com under the MIT license.

```sh
npm i -g @ptthien/acc
acc init
acc sync .
acc hooks install
```

Install it globally. `acc sync` writes the MCP server as node plus the absolute path of this install's `bin/acc.js`; with `npx` that path is in the npx cache, which npm can clear or replace, so the MCP server and hooks stop working. `npx @ptthien/acc <command>` only suits trying one command. After upgrading, run `acc hooks install` again.

`acc init` records the registry it uses as `accPath` in `~/.acc/machine.yaml`: the clone you run it in, otherwise the `pack/` folder of this package.
To use another registry, pass `--registry <dir>` or set `ACC_REGISTRY` (or `ACC_ROOT`) to a folder with `acc.config.yaml` and `registry/`.

The `multilingual-e5-small` embedding model is downloaded into `<ACC_HOME>/models` on first use and is not part of the package.

## Dashboard

```sh
acc dashboard [--port 3456] [--no-open]
```

Serves the web dashboard from the package (`dashboard/`, the built Vite SPA of `apps/dashboard`: static files, no external network requests) and opens the browser. It starts the local ACC server if it is not running and proxies `/api` to it with the server token. It listens on `127.0.0.1` only. The default port is 3456; if it is taken the command stops with an error instead of picking another. `apps/web` (Next.js) is not part of the package.

Build from the repository: `pnpm build`, then `pnpm --filter @ptthien/acc pack` (the `prepack` script rebuilds `dist/` and `pack/`, and builds `apps/dashboard` for `dashboard/`).
