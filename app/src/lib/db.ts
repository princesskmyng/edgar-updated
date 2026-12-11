import "server-only";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Open data/edgar.db (built by pipeline/build.py) read-only for one unit of work.
 *  Opening per request means a rebuild shows up on the next page load. Set EDGAR_DB to point elsewhere. */
export function withDb<T>(fn: (db: DatabaseSync) => T): T {
  const file = process.env.EDGAR_DB || path.join(process.cwd(), "..", "data", "edgar.db");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
