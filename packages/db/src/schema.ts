import { sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Placeholder table so the Drizzle SQLite schema typechecks.
 * Intended driver: Node's built-in `node:sqlite` (Node >= 22.13).
 * This scaffold does not open a connection and does not ship migrations.
 */
export const scaffoldMeta = sqliteTable("scaffold_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
