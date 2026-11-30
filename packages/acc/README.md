# @phamthanhthien/acc

Agent Control Center CLI. It ships the registry (`pack/`) and renders it into Cursor, Kiro, Claude Code, Codex and `AGENTS.md`.

Needs Node.js 22.16 or newer. The package is private on GitHub Packages (`@phamthanhthien:registry=https://npm.pkg.github.com`).

```sh
npm i -g @phamthanhthien/acc
acc init
acc sync .
acc hooks install
```

Install it globally. `acc sync` writes the MCP server as node plus the absolute path of this install's `bin/acc.js`; with `npx` that path is in the npx cache, which npm can clear or replace, so the MCP server and hooks stop working. `npx @phamthanhthien/acc <command>` only suits trying one command. After upgrading, run `acc hooks install` again.

`acc init` records the registry it uses as `accPath` in `~/.acc/machine.yaml`: the clone you run it in, otherwise the `pack/` folder of this package.
To use another registry, pass `--registry <dir>` or set `ACC_REGISTRY` (or `ACC_ROOT`) to a folder with `acc.config.yaml` and `registry/`.

The `multilingual-e5-small` embedding model is downloaded into `<ACC_HOME>/models` on first use and is not part of the package.

## Dashboard

```sh
acc dashboard [--port 3456] [--no-open]
```

Runs the web dashboard from the package (`dashboard/`, a Next.js standalone server) and opens the browser. It listens on `127.0.0.1` only. The default port is 3456; if it is taken the command stops with an error instead of picking another. `next`, `react` and `react-dom` are dependencies of this package, and the server finds them and `sqlite-vec` in the install's `node_modules`. The registry comes from the same lookup as the other commands (`--registry`, `ACC_REGISTRY`, `ACC_ROOT`, `accPath`, `pack/`).

Build from the repository: `pnpm build`, then `pnpm --filter @phamthanhthien/acc pack` (the `prepack` script rebuilds `dist/` and `pack/`, and builds `apps/web` with `NEXT_PRIVATE_STANDALONE=1` for `dashboard/`; that replaces `apps/web/.next`, so stop `next dev` first).
