---
title: Packaging and installing on another machine
order: 14
icon: tag
summary: The @phamthanhthien/acc package on GitHub Packages: how to install, upgrade, release and the checks before publishing.
---

# Packaging and installing on another machine

ACC is a personal tool. The machine owner installs the private package `@phamthanhthien/acc` on their own machine. There is no ACC server, no account, and no team mode or multi-machine sync.

## The `@phamthanhthien/acc` package
One package holds the CLI, the MCP server, the hook shim, the registry (`pack/`) and the dashboard (`dashboard/`). The package is private, is not on npmjs.com and needs a GitHub token with the `read:packages` scope. The current version in `packages/acc/package.json` is `0.1.0`.

- **Where to open:** [About](/settings/about) for the running build
- **CLI / MCP:** `pnpm build` then `pnpm --filter @phamthanhthien/acc pack` to create the tarball
- **Settings:** `engines.node >= 22.16.0`. `files` contains `bin`, `dist`, `pack`, `dashboard`. `publishConfig.registry` is `https://npm.pkg.github.com`
- **Limits:** `registry/` is inside the package, so every rule edit needs a new package release. The memory model `multilingual-e5-small` is not in the package; it is downloaded to `~/.acc/models`

## Install with npm from GitHub Packages
Put your token in `~/.npmrc` (or the project's `.npmrc`), then install globally so `acc` is on the PATH and has a stable install folder.

```text
@phamthanhthien:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=YOUR_GITHUB_TOKEN
```

```sh
npm i -g @phamthanhthien/acc
acc init
acc sync .
acc hooks install
acc dashboard
```

- **Where to open:** none
- **CLI / MCP:** `npm i -g @phamthanhthien/acc`, then `acc init`, `acc sync .`, `acc hooks install`, `acc dashboard`
- **Settings:** `--registry <dir>`, `ACC_REGISTRY`, `ACC_ROOT` point commands at another registry folder (for example a clone)
- **Limits:** Do not install with `npx`. `npx` does not put `acc` on the PATH, and the paths it writes are in the npx cache, which npm can delete or replace; then MCP and hooks stop working. `acc doctor` warns when `acc` runs from an `_npx` folder

## Upgrade and `acc hooks install`
After you upgrade the package, run `acc hooks install` again. The command copies the hook script from the current install into `~/.acc/bin` and rewrites the hooks for the repos you chose.

- **Where to open:** [Health](/settings/health) shows the warning about an outdated hook script
- **CLI / MCP:** `acc hooks install [ws...|--all] [--target t] [--scope workspace|user] [--kiro-agent name] [--dry-run]`, `acc hooks status [--json]`, `acc hooks uninstall [ws...|--all] [--target t]`
- **Settings:** `--kiro-agent <name>` chooses which kiro-cli agent receives the hook; the name must not start with `kirocrew-`
- **Limits:** `acc doctor` reports `hook script is outdated (acc hooks install)` when the installed script differs from the one in the package. Hooks run with an absolute node path; if that node is gone, the hook cannot run

## The registry of an install
An install uses the registry packaged in `pack/` (`acc.config.yaml`, `registry/`, the shim source). Order in which the registry is found: `--registry` or `ACC_REGISTRY`, then `ACC_ROOT`, then `accPath` in `machine.yaml`, then the package's `pack/`, then a search upward from the current folder, and last the clone that is running the module.

- **Where to open:** [Paths & database](/settings/system), the **Registry** row
- **CLI / MCP:** `acc doctor` prints the line `root <path> (from <source>)`
- **Settings:** `accPath` in `~/.acc/machine.yaml`. To use the packaged registry, delete `accPath` or set it to the package's `pack/` folder
- **Limits:** `acc doctor` warns when an install reads a registry other than its own `pack/`, for example an old `accPath` pointing into a clone. `acc release` refuses to run on a registry inside an install

## Releasing the package
`pnpm release:package patch|minor|major` only changes `version` in `packages/acc/package.json`; it does not commit and does not tag. You commit, then push the tag `acc-v<version>`. The `Publish` workflow checks that the tag matches the version, builds, runs `check:pack`, test-installs the tarball and then publishes that exact tarball with `secrets.GITHUB_TOKEN`.

- **Where to open:** none
- **CLI / MCP:** `pnpm release:package patch|minor|major`
- **Settings:** The workflow `.github/workflows/publish.yml`, which runs when the tag `acc-v<version>` is pushed, with permission `packages: write`
- **Limits:** No tag means no publish. According to `docs/plan-packaging.md`, the workflow is written but has never run; the machine owner needs to confirm that `GITHUB_TOKEN` has enough permission to write packages for the repo and push the first tag themselves

## Releasing rules (`acc release`)
`acc release` is separate from releasing the package. The command only raises `rulesVersion` and applies the tag `rules@x.y.z` in a clone.

- **Where to open:** [Versions](/library/versions)
- **CLI / MCP:** `acc release patch|minor|major`
- **Settings:** `rulesVersion` in `acc.config.yaml`
- **Limits:** It refuses to run when the registry is in `node_modules` or is the `pack/` of an install

## Checks before publishing
Two scripts check the tarball. `check:pack` reads `npm pack --dry-run --json` and stops when the tarball contains personal files (`.agents/`, `.env*`, `*.db`, `machine.yaml`, `apps/web/src`, the project-rules folder, `docs/`, test files), native files (`.node`, `.dylib`, `.so`, `.dll`) or `sharp`. `check:install` installs the tarball into a temporary prefix with temporary `ACC_HOME`, `HOME` and `USERPROFILE`, then runs the CLI.

- **Where to open:** none
- **CLI / MCP:** `pnpm --filter @phamthanhthien/acc check:pack`, `pnpm --filter @phamthanhthien/acc check:install -- --tarball <file>`
- **Settings:** `check:install` also accepts `--dashboard` (port 3999) and `--space` (rerun in a folder with a space in its name)
- **Limits:** The CI job `Pack and install` (macOS, Windows) runs both checks, with permission `contents: read`, and does not publish. `check:pack` also blocks a `profiles:` block in the packaged `acc.config.yaml`

## Not for teams or multiple machines
ACC has no sync between machines and no team features. Data is in each machine's `~/.acc`. Each machine installs the package on its own, runs `acc init` on its own and has its own `machineId`.

- **Where to open:** [Machines](/settings/machines) for the current machine
- **CLI / MCP:** none
- **Settings:** none
- **Limits:** Team Center (Phase 2) has been postponed since 30/11/2026. There is no `acc registry pull`; the registry always travels with the package version. To make a second machine use the same rules, install the same package version on that machine

## Not yet available
- Team Center and data sync between machines (spec-phase1 §Phase 2, `docs/plan-packaging.md` section "Không làm"). Postponed, not in the code.
- CLI self-update (`docs/plan-packaging.md`, "Không làm").
- Dashboard distribution through Docker (`docs/plan-packaging.md`, "Không làm").
- MCP over HTTP. Port 3738 on [Paths & database](/settings/system) is only a reserved placeholder and is locked (spec-phase1).
