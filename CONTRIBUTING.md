# Contributing

ACC is a personal tool and early (0.x). Issues and pull requests are welcome, but I may be slow to answer or decline a change that does not fit. For anything large, open an issue first.

## Setup

Requirements: Node.js 22.16 (`.nvmrc`) and pnpm 10.

```sh
pnpm install
pnpm build
```

Set `ACC_HOME=<temp dir>` when you run `acc` from the clone, so it does not write to your real `~/.acc`.

## Checks

CI runs these on macOS and Windows. Run them before you open a pull request:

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

## Conventions

- Commits follow Conventional Commits with a Sentence-case subject, for example `fix: Keep the hook script path stable`. Allowed types: `build`, `ci`, `chore`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style`, `test`. Body lines are at most 100 characters. commitlint checks this in a git hook and in review.
- File names are kebab-case.
- Code comments are in English.
- Write `\n` line endings. Files ACC manages are hashed after CRLF is converted to LF.
- Keep real names, paths and company or repo names out of code, tests, docs and fixtures. A test fails when it finds them in tracked files; use neutral sample names.
- Do not commit agent scratch files (`.agents/`), local databases, screenshots or browser probe scripts. They are in `.gitignore`.
- Shell commands in tests that go through `spawnGroup` must use `nodeCmd()` from `@acc/acp/runs/test-commands`
  (cmd.exe on Windows does not understand POSIX shell syntax). Compare paths with `samePath()`. Truly POSIX-only
  cases stay under a `posix` / `describe.skip` block. `pnpm check:test-commands` enforces this.

## Pull requests

Keep a pull request to one change, with tests for new behavior. The full CI must pass on both
`Verify (macos-latest)` and `Verify (windows-latest)` (push the branch or open a PR and wait) before merge.
Local `pnpm test` twice with zero failures is not enough on its own.

By contributing you agree that your work is released under the MIT license of this repository.
