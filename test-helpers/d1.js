// A tiny stand-in for the D1 binding, backed by Node's built-in SQLite, so the SQL in src/db/ can be tested
// against the real migrations without Cloudflare. Supports the calls the db layer uses:
// prepare(sql).bind(...).first() / .all() / .run(), and batch([...]) (run in one transaction).

import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const MIGRATIONS = fileURLToPath(new URL("../migrations/", import.meta.url));

export function createTestDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith(".sql")).sort()) {
    sqlite.exec(fs.readFileSync(MIGRATIONS + file, "utf8"));
  }

  const statement = (sql, params = []) => ({
    bind: (...values) => statement(sql, values),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }),
    _exec: () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }),
  });

  return {
    sqlite,
    prepare: sql => statement(sql),
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map(s => s._exec());
        sqlite.exec("COMMIT");
        return results;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  };
}
