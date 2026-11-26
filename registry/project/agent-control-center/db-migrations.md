---
id: acc-db-migrations
title: ACC database changes
description: How tables and columns are added to acc.db.
activation: glob
globs: ["packages/db/src/**"]
tags: [sqlite, drizzle]
enabled: false
priority: 50
owner: me
---
# Database changes

- The schema is created by the `MIGRATION` string in `packages/db/src/client.ts` with `CREATE TABLE IF NOT EXISTS`, run on every `openDatabase`. Mirror each table in `packages/db/src/schema.ts` for Drizzle.
- A column added to an existing table goes into `COLUMN_UPGRADES` in the same file, because `IF NOT EXISTS` cannot alter a table that already exists.
- Multi-row writes use `db.$sqlite` inside `BEGIN IMMEDIATE` ... `COMMIT`, with `ROLLBACK` on error (see `applySwitchBatch`, `replaceSpeckitIndex`).
- `acc.db` holds machine state: switches, sync runs, telemetry and the Spec Kit index. The registry content stays in files under `registry/`.
