# Contributing

ACC is a personal tool and early (0.x). Issues and pull requests are welcome, but I may be slow to answer or decline a
change that does not fit. For anything large, open an issue first.

## Setup

Requirements: Node.js 22.16 (`.nvmrc`) and pnpm 10 (`packageManager` is `pnpm@10.33.4`).

```sh
pnpm install
pnpm build
```

Set `ACC_HOME=<temp dir>` when you run `acc` from the clone, so it does not write to your real `~/.acc`.

```sh
pnpm exec acc init
pnpm exec acc sync .
pnpm --filter @ptthien/acc exec acc dashboard
# or, for hot reload: pnpm --filter @acc/dashboard dev
```

`pnpm exec acc` does not put `acc` on the PATH. MCP entries that `acc init` and `acc sync` write use the absolute node
binary and absolute `bin/acc.js` of the CLI that wrote them, so PATH is not required.

## Pack and release the npm package

The publishable CLI is `packages/acc` (`@ptthien/acc`):

```sh
pnpm build
pnpm --filter @ptthien/acc pack
```

The `prepack` script rebuilds `dist/` and `pack/`, and builds `apps/dashboard` into `dashboard/`.

`pnpm release:package patch|minor|major` only bumps `packages/acc/package.json`. Commit it and push the tag
`acc-v<version>`; the Publish workflow verifies the tag, runs the full checks and stages the tarball on npmjs.com
with `npm stage publish` and npm trusted publishing (no token secret). Staging does not make the package public:
approve it on npmjs.com (Staged Packages tab) or run `npm stage approve <id>` (asks for 2FA). Nothing is staged
without that tag.

`pnpm --filter @ptthien/acc check:pack` lists what `npm pack` would ship and fails on personal files, native binaries
or `sharp`. `pnpm --filter @ptthien/acc check:install -- --tarball <file>` installs a tarball into a temp prefix with
a temp `ACC_HOME` and runs the CLI. `acc release` is for the rules version (`rules@x.y.z`) and refuses to run on the
registry inside an installed package.

## Registry path (`accPath`, `--registry`, `ACC_REGISTRY`)

`acc init` records the registry it uses as `accPath` in `~/.acc/machine.yaml`: the clone you run it in, otherwise the
`pack/` folder of the installed package. To use another registry, pass `--registry <dir>` or set `ACC_REGISTRY` (or
`ACC_ROOT`) to a folder with `acc.config.yaml` and `registry/`.

The `multilingual-e5-small` embedding model is downloaded into `<ACC_HOME>/models` on first use and is not part of the
package.

## Checks

CI runs these on macOS, Ubuntu and Windows. Run them before you open a pull request:

```sh
pnpm check:cycles
pnpm check:test-commands
pnpm lint
pnpm format:check
pnpm typecheck
pnpm build
pnpm test
pnpm --filter @acc/hooks-runtime exec node scripts/bench.mjs 100 --enforce
pnpm --filter @ptthien/acc check:pack
```

## Branch workflow

- Open feature branches from `main`.
- Open pull requests into `develop`.
- Release by merging `develop` into `main` and tagging `acc-v<version>`.

## Conventions

- Commits follow Conventional Commits with a Sentence-case subject, for example
  `fix: Keep the hook script path stable`. Allowed types: `build`, `ci`, `chore`, `docs`, `feat`, `fix`, `perf`,
  `refactor`, `revert`, `style`, `test`. Body lines are at most 100 characters. commitlint checks this in a git hook
  and in review.
- File names are kebab-case.
- Code comments are in English.
- Write `\n` line endings. Files ACC manages are hashed after CRLF is converted to LF.
- Keep real names, paths and company or repo names out of code, tests, docs and fixtures. A test fails when it finds
  them in tracked files; use neutral sample names.
- Do not commit agent scratch files (`.agents/`), local databases, screenshots or browser probe scripts. They are in
  `.gitignore`.
- Shell commands in tests that go through `spawnGroup` must use `nodeCmd()` from `@acc/acp/runs/test-commands`
  (cmd.exe on Windows does not understand POSIX shell syntax). Compare paths with `samePath()`. Truly POSIX-only
  cases stay under a `posix` / `describe.skip` block. `pnpm check:test-commands` enforces this.

## Pull requests

Keep a pull request to one change, with tests for new behavior. The full CI must pass on
`Verify (macos-latest)`, `Verify (ubuntu-latest)` and `Verify (windows-latest)` (push the branch or open a PR and wait)
before merge. Local `pnpm test` twice with zero failures is not enough on its own.

By contributing you agree that your work is released under the MIT license of this repository.
