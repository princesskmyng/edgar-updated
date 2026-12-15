import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const dbFile = () => process.env.EDGAR_DB || path.join(process.cwd(), "..", "data", "edgar.db");

/** True when the database has been built (the file exists and isn't empty). */
export function dbExists() {
  try { return fs.statSync(dbFile()).size > 0; } catch { return false; }
}

export class DbMissingError extends Error {
  constructor(file: string) { super(`Database not found at ${file}. Run "npm run data" first.`); this.name = "DbMissingError"; }
}

/** Open data/edgar.db (built by pipeline/build.py) read-only for one unit of work.
 *  Opening per request means a rebuild shows up on the next page load. Set EDGAR_DB to point elsewhere. */
export function withDb<T>(fn: (db: DatabaseSync) => T): T {
  const file = dbFile();
  if (!dbExists()) throw new DbMissingError(file);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
