---
id: line-endings
title: Write files with LF
description: Normalize newlines before hashing so Windows checkouts do not look drifted.
activation: always
critical: true
locked: true
tags: [git]
scope: workspace
priority: 10
owner: me
since: 0.1.0
---
Always write `\n` line endings in files ACC manages. Hash them after converting CRLF to LF.
