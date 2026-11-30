# @phamthanhthien/acc

Agent Control Center CLI. It ships the registry (`pack/`) and renders it into Cursor, Kiro, Claude Code, Codex and `AGENTS.md`.

Needs Node.js 22.16 or newer. The package is private on GitHub Packages (`@phamthanhthien:registry=https://npm.pkg.github.com`).

```sh
npx @phamthanhthien/acc init
npx @phamthanhthien/acc sync .
npx @phamthanhthien/acc hooks install
```

`acc init` records the registry it uses as `accPath` in `~/.acc/machine.yaml`: the clone you run it in, otherwise the `pack/` folder of this package.
To use another registry, pass `--registry <dir>` or set `ACC_REGISTRY` (or `ACC_ROOT`) to a folder with `acc.config.yaml` and `registry/`.

The `multilingual-e5-small` embedding model is downloaded into `<ACC_HOME>/models` on first use and is not part of the package.

Build from the repository: `pnpm build`, then `pnpm --filter @phamthanhthien/acc pack` (the `prepack` script rebuilds `dist/` and `pack/`).
