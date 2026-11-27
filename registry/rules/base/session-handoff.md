---
id: session-handoff
title: Session handoff
description: Pick up unfinished work from the last session and leave a handoff for the next one.
activation: always
critical: false
locked: false
tags: [handoff]
scope: workspace
priority: 5
owner: me
since: 1.3.0
---
- Before answering the first message of a chat, call the agent-control-center MCP tool `resume_context`. If it returns a handoff, state the goal and the next step in at most 3 lines, then continue from there. If it returns `found: false`, carry on.
- When a task ends, or the user says "bàn giao" or "handoff", call `save_handoff` with `goal`, `done`, `decisions` and `next`. Keep each field short and plain, with no secrets.
