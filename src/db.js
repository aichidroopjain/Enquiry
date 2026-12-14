// Database access. Works with a Turso database (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN) or,
// for testing on a computer, with a plain file ("file:local.db").
// Every table name starts with "ef_", so this site can share a database with another site safely.
import { createClient } from '@libsql/client';

const SCHEMA = [
  // leads, team members, tasks and settings, each kept as one JSON record
  `CREATE TABLE IF NOT EXISTS ef_docs (
     col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL,
     PRIMARY KEY (col, id))`,
  // sign-in details of the team; the PIN itself is never stored, only a one-way hash
  `CREATE TABLE IF NOT EXISTS ef_staff_auth (
     id TEXT PRIMARY KEY, name_key TEXT NOT NULL UNIQUE, pin_hash TEXT NOT NULL, stamp TEXT NOT NULL,
     fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0)`,
  // one row per lead that holds a call slot, so the public form can show which slots are full
  `CREATE TABLE IF NOT EXISTS ef_slots (ref TEXT PRIMARY KEY, date TEXT NOT NULL, hour INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ef_slots_date ON ef_slots (date, hour)`,
  // what AMFI answered for an ARN, kept for a while so AMFI is not asked again and again
  `CREATE TABLE IF NOT EXISTS ef_amfi (arn TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL)`,
  // counters that stop one visitor from flooding the form, the lookup or the sign-in
  `CREATE TABLE IF NOT EXISTS ef_rate (k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ef_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
];

const plain = (rs, row) => Object.fromEntries(rs.columns.map((name, i) => [name, row[i]]));

class Database {
  constructor(client) { this.client = client; }
  async all(sql, args = []) { const rs = await this.client.execute({ sql, args }); return rs.rows.map(r => plain(rs, r)); }
  async first(sql, args = []) { return (await this.all(sql, args))[0] || null; }
  async run(sql, args = []) { const rs = await this.client.execute({ sql, args }); return rs.rowsAffected; }
  // all statements succeed together or none does
  async batch(list) { return this.client.batch(list.map(([sql, args = []]) => ({ sql, args })), 'write'); }
}

let ready = null;   // one connection per running copy of the server; tables are created on first use

// Returns the database, or null when no database has been connected yet.
export function openDatabase(vars) {
  const url = vars.TURSO_DATABASE_URL || vars.LIBSQL_URL || vars.DATABASE_URL;
  if (!url) return null;
  if (!ready) {
    ready = (async () => {
      const client = createClient({ url, authToken: vars.TURSO_AUTH_TOKEN || vars.LIBSQL_AUTH_TOKEN || vars.DATABASE_AUTH_TOKEN });
      await client.batch(SCHEMA, 'write');     // "CREATE ... IF NOT EXISTS": safe to run every time
      return new Database(client);
    })().catch(err => { ready = null; throw err; });
  }
  return ready;
}
