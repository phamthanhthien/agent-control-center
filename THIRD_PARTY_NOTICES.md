# Third-party notices

ACC itself is MIT licensed (see `LICENSE`). It includes or uses the following third-party material.

## Archify (Apache-2.0)

`registry/tools/vendor/archify/` is a vendored copy of Archify v3.3.4, licensed under the Apache License 2.0.
Its `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md` and `LICENSE-MIT` (for code from before the license change)
are kept in that folder. Changes made by ACC are listed in `registry/tools/vendor/archify/ACC-MODIFICATIONS.md`.

## agency-agents (MIT)

Curated role profiles under `registry/agents/` (`code-reviewer`, `frontend-architect`,
`security-auditor`, `test-engineer`) are adapted from
[msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) at commit
`dca2ec4dfad654e7e0b355786aa79566ecdeb7d1`. `debugger` is ACC-authored in the same style.
Upstream is MIT (Copyright (c) 2025 AgentLand Contributors). Bodies were shortened and
rewritten for ACC frontmatter; see each file's role text.

## shadcn/ui skill (MIT)

`registry/skills/shadcn/SKILL.md` is adapted from the official shadcn/ui skill in
[shadcn-ui/ui](https://github.com/shadcn-ui/ui). The **shadcn** Library tool runs
`npx shadcn@latest mcp` and is not vendored.

## pstack skill

`registry/skills/pstack/SKILL.md` is a lean ACC workflow entry inspired by
[backnotprop/pstack](https://github.com/backnotprop/pstack) / poteto-mode. It does not
vendor the full upstream skill tree.

## Embedding model (downloaded at runtime)

The memory index downloads `Xenova/multilingual-e5-small` from Hugging Face into `~/.acc/models/` the first
time it needs embeddings. The model is not committed to this repository or shipped in the npm package.
It is published under the MIT license by its authors; check the model card for the current terms.

## npm dependencies

Dependencies keep their own licenses. See `pnpm-lock.yaml` for the exact versions.
