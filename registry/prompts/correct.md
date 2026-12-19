---
id: correct
title: Correct
description: Tell the agent it broke a rule, so ACC records the correction.
---
The person says you did something wrong. Do this now:

1. Say in one sentence what you did and in one sentence what is right instead. Use plain words, no secrets and no code longer than one line.
2. Call the ACC MCP tool `record_correction` with `wrong` (what you did) and `right` (what is right). Add `ruleId` when you know which rule covers it, and `paths` for the files involved.
3. If the answer lists `matchedRules`, tell the person which rule it falls under.
4. Then fix the work as the person asked.
