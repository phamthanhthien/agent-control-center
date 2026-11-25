---
id: acc-bootstrap
title: ACC bootstrap
description: Call ACC MCP before planning or editing.
activation: always
critical: true
locked: true
tags: [acc]
scope: workspace
priority: 0
---
# ACC bootstrap (managed by agent-control-center)

- Before planning or editing code, call the `get_rules` tool with the paths you will touch and follow the result.
- When a task matches a workflow, call `get_skill` or use the ACC prompt.
- If ACC MCP does not respond, tell the user and continue with the critical rules already in the repo.
