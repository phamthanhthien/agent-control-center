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
- A session start may print `[ACC profile · repo]` and `[ACC memory · repo · N mục]`: what ACC remembers about this repo, one memory per line, each ending in `[mem:<id>]`. Use it. By default the block holds confirmed memories only; a line marked `chưa xác nhận` is a lead, not a fact. When you hit an error, are about to make an architecture decision, or work in code you do not know, call `memory_search` first; it returns confirmed memories unless you pass `includePending`.
- When a decision is made or a hard bug is fixed, call `memory_save` with one self-contained sentence (at most 300 characters, no secrets) and its type: decision, fix, convention, lesson or fact. If a remembered line is wrong or out of date, call `memory_forget` with its id: for a memory you did not save in this chat it only flags it for a person to review.
