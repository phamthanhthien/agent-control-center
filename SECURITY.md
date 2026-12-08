# Security policy

ACC is a personal tool at version 0.x. There is no support promise, but security reports are welcome and I will read them.

## Report a vulnerability

Use GitHub private vulnerability reporting: open the **Security** tab of the repository and choose **Report a vulnerability**. Please do not open a public issue for a security problem. If the tab is not available, open an issue that says only that you have a security report, without details, and I will reply with a way to send it.

Include the ACC version (`npm ls -g @ptthien/acc`), your operating system, and the steps to reproduce.

## What ACC does on your machine

Knowing this helps you judge what counts as a vulnerability:

- ACC writes configuration files of other tools: rules, MCP server entries and hooks for Cursor, Kiro, Claude Code and Codex. It records a hash of each file so you can see hand edits.
- Hooks run on your machine each time an agent session starts or ends, and record session activity in `~/.acc/acc.db`. Prompts and replies are stored only while the workspace content switch is on (see the README), except for chats you run through ACC itself.
- The dashboard listens on `127.0.0.1` only, and its write actions only accept requests to `127.0.0.1`.
- Nothing is sent to an ACC server. There is no account and no telemetry. The memory model `Xenova/multilingual-e5-small` is downloaded from Hugging Face on first use.
- Hooks redact common secret patterns before storing text, but redaction is best effort. Treat `~/.acc` as sensitive.

## Supported versions

Only the latest published version of `@ptthien/acc` gets fixes.
