import type { Database } from 'better-sqlite3';

const schema = `CREATE TABLE imported_transfer_import (
  transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES user(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  bank_format TEXT NOT NULL CHECK(bank_format IN ('grupo-mutual', 'bac-credomatic')),
  source_reference TEXT,
  UNIQUE(user_id, request_id)
)`;
const normalize = (sql: string) => sql.replace(/\bIF NOT EXISTS\b/gi, '').replace(/[\s;]/g, '');

export function importedTransferImportReady(db: Database): boolean {
  const row = db
    .prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='imported_transfer_import'")
    .get() as { sql: string } | undefined;
  return Boolean(
    row &&
    normalize(row.sql) === normalize(schema) &&
    !db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='trigger' AND tbl_name='imported_transfer_import'",
      )
      .get(),
  );
}

export function installImportedTransferImport(db: Database) {
  db.transaction(() => {
    db.exec(schema.replace('CREATE TABLE', 'CREATE TABLE IF NOT EXISTS'));
    if (
      db.pragma('foreign_keys', { simple: true }) !== 1 ||
      !importedTransferImportReady(db) ||
      db.prepare("SELECT 1 FROM pragma_foreign_key_check('imported_transfer_import') LIMIT 1").get()
    ) {
      throw new Error('Incompatible transfer import storage; setup rolled back.');
    }
  }).immediate();
}

/** SQL for a transactions row aliased as t. */
export function importedTransferPending(db: Database): string {
  return importedTransferImportReady(db)
    ? 'EXISTS (SELECT 1 FROM imported_transfer_import i WHERE i.transaction_id = t.id AND i.user_id = t.user_id)'
    : '0';
}
