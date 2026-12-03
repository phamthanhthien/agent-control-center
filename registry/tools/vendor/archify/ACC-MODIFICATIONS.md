# Modifications by ACC

This is a vendored copy of Archify 3.3.4 (Apache-2.0). Per section 4(b) of the license, this file marks the changed file.

- `bin/archify.mjs`: on 2026-12-02 ACC added two lines right after the import block, with a one-line comment:
  `process.env.ARCHIFY_UPDATE_CHECK_DISABLED ??= '1'` and `process.env.ARCHIFY_UPDATE_NOTICE_DISABLED ??= '1'`.

Why: ACC cannot put `privacy.env` into the shell where an agent runs the skill, so only a change inside the vendored
entry point always switches the update check and notice off. A value set by the user still wins (`??=`).

Each Archify upgrade must re-apply this patch. A test in `packages/core/src/tools/tools.test.ts` fails if it is missing.
LICENSE and NOTICE are unchanged.
