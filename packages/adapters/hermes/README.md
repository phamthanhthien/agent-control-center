# @acc/adapters-hermes

Hermes Agent (Nous Research) target. What it does and does not write, with the sources:

- **MCP:** the ACC server goes into `mcp_servers:` of `<hermes home>/config.yaml` (`HERMES_HOME`, else `~/.hermes`), in a marked region.
  User-level only: Hermes has no per-repo MCP file. https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp
- **Rules:** nothing. Hermes reads `AGENTS.md`, so turn the `agents-md` target on. https://hermes-agent.nousresearch.com/docs/user-guide/features/context-files
- **Skills:** nothing. Hermes reads `~/.hermes/skills/` and `skills.external_dirs`.
- **Hooks:** not written. Hermes has shell hooks (`hooks:` in `config.yaml`) but each hook needs the user's approval and a
  duplicate key in that block breaks the file; see docs/features/en/hooks.md for the manual setup.
