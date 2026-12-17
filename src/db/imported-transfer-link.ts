import type { Database } from 'better-sqlite3';

const table = 'imported_transfer_link';
const schema = {
  [table]: `CREATE TABLE imported_transfer_link (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES user(id) ON DELETE RESTRICT,
    outflow_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
    inflow_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
    previous_link_id INTEGER REFERENCES imported_transfer_link(id) ON DELETE RESTRICT,
    linked_at TEXT NOT NULL,
    unlinked_at TEXT,
    CHECK (outflow_id <> inflow_id)
  )`,
  idx_imported_transfer_outflow: `CREATE INDEX idx_imported_transfer_outflow
    ON imported_transfer_link(outflow_id, id DESC)`,
  idx_imported_transfer_inflow: `CREATE INDEX idx_imported_transfer_inflow
    ON imported_transfer_link(inflow_id, id DESC)`,
  idx_imported_transfer_attempt: `CREATE UNIQUE INDEX idx_imported_transfer_attempt
    ON imported_transfer_link(outflow_id, inflow_id, COALESCE(previous_link_id, 0))`,
  imported_transfer_exclusive_membership: `CREATE TRIGGER imported_transfer_exclusive_membership
    BEFORE INSERT ON imported_transfer_link
    WHEN NEW.unlinked_at IS NULL AND EXISTS (
      SELECT 1 FROM imported_transfer_link WHERE unlinked_at IS NULL
        AND (outflow_id IN (NEW.outflow_id, NEW.inflow_id)
          OR inflow_id IN (NEW.outflow_id, NEW.inflow_id))
    )
    BEGIN
      SELECT RAISE(ABORT, 'Movement already linked');
    END`,
  imported_transfer_close_only: `CREATE TRIGGER imported_transfer_close_only
    BEFORE UPDATE ON imported_transfer_link
    WHEN OLD.unlinked_at IS NOT NULL OR NEW.unlinked_at IS NULL OR NEW.id <> OLD.id
      OR NEW.user_id <> OLD.user_id OR NEW.outflow_id <> OLD.outflow_id
      OR NEW.inflow_id <> OLD.inflow_id OR NEW.previous_link_id IS NOT OLD.previous_link_id
      OR NEW.linked_at <> OLD.linked_at
    BEGIN
      SELECT RAISE(ABORT, 'Transfer link history can only be closed');
    END`,
};
const normalize = (sql: string) => sql.replace(/\bIF NOT EXISTS\b/gi, '').replace(/[\s;]/g, '');

export function importedTransferLinksReady(db: Database): boolean {
  if (db.pragma('foreign_keys', { simple: true }) !== 1) return false;
  const objects = db
    .prepare('SELECT name, sql FROM sqlite_schema WHERE tbl_name = ?')
    .all(table) as Array<{ name: string; sql: string | null }>;

  return (
    objects.length === Object.keys(schema).length &&
    objects.every(({ name, sql }) => {
      const expected = Object.prototype.hasOwnProperty.call(schema, name)
        ? schema[name as keyof typeof schema]
        : null;
      return Boolean(sql && expected && normalize(sql) === normalize(expected));
    })
  );
}

export function installImportedTransferLinks(db: Database): void {
  db.transaction(() => {
    const { count } = db
      .prepare(
        `SELECT count(*) AS count FROM sqlite_schema
        WHERE type = 'table' AND name IN ('user', 'transactions', 'transaction_line')`,
      )
      .get() as { count: number };
    if (count !== 3) throw new Error('An existing Zandaka ledger is required.');

    for (const sql of Object.values(schema)) {
      db.exec(sql.replace(/^CREATE (TABLE|INDEX|UNIQUE INDEX|TRIGGER)/, '$& IF NOT EXISTS'));
    }
    if (
      !importedTransferLinksReady(db) ||
      db.prepare("SELECT 1 FROM pragma_foreign_key_check('imported_transfer_link') LIMIT 1").get()
    ) {
      throw new Error('Incompatible imported transfer storage; setup rolled back.');
    }
  }).immediate();
}
