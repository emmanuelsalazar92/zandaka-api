import type { Database } from 'better-sqlite3';

const objects = {
  transaction_correction: `CREATE TABLE transaction_correction (
    id INTEGER PRIMARY KEY,
    transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
    user_id INTEGER NOT NULL REFERENCES user(id) ON DELETE RESTRICT,
    request_id TEXT NOT NULL UNIQUE,
    intent_hash TEXT NOT NULL,
    original_json TEXT NOT NULL CHECK(json_valid(original_json)),
    receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json))
  )`,
  correction_history:
    'CREATE INDEX correction_history ON transaction_correction(transaction_id, id)',
  correction_no_edit: `CREATE TRIGGER correction_no_edit BEFORE UPDATE ON transaction_correction
    BEGIN SELECT RAISE(ABORT, 'Immutable correction'); END`,
  correction_no_delete: `CREATE TRIGGER correction_no_delete BEFORE DELETE ON transaction_correction
    BEGIN SELECT RAISE(ABORT, 'Immutable correction'); END`,
};

export function correctionsReady(db: Database) {
  const entries = db
    .prepare(
      "SELECT name,sql FROM sqlite_schema WHERE tbl_name='transaction_correction' AND sql IS NOT NULL",
    )
    .all() as { name: string; sql: string }[];
  return (
    entries.length === Object.keys(objects).length &&
    Object.entries(objects).every(([name, sql]) =>
      entries.some((row) => row.name === name && row.sql === sql),
    )
  );
}

export function installCorrections(db: Database) {
  db.transaction(() => {
    for (const sql of Object.values(objects))
      db.exec(sql.replace(/^CREATE (TABLE|INDEX|TRIGGER) /, 'CREATE $1 IF NOT EXISTS '));
    if (
      !correctionsReady(db) ||
      db.prepare("PRAGMA foreign_key_check('transaction_correction')").get()
    )
      throw new Error('Incompatible transaction correction storage');
  }).immediate();
}
