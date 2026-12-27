import type { Database } from 'better-sqlite3';

const schema = `CREATE TABLE report_snapshot_trace (
  snapshot_id INTEGER PRIMARY KEY REFERENCES report_snapshot(id) ON DELETE CASCADE,
  captured_on TEXT NOT NULL,
  rate_source TEXT NOT NULL CHECK(rate_source IN ('stored','manual','api','none')),
  rate_effective_date TEXT,
  ccss_revision TEXT,
  income_tax_revision TEXT
)`;
const normalize = (sql: string) => sql.replace(/\bIF NOT EXISTS\b/gi, '').replace(/[\s;]/g, '');

export function reportTraceReady(db: Database) {
  const table = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='report_snapshot_trace'")
    .get() as { sql: string } | undefined;
  return (
    !!table &&
    normalize(table.sql) === normalize(schema) &&
    !db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='trigger' AND tbl_name='report_snapshot_trace'",
      )
      .get()
  );
}

export function installReportTrace(db: Database) {
  db.transaction(() => {
    db.prepare(
      'SELECT id, generated_at, exchange_rate_used, ccss_rule_set_id, income_tax_rule_set_id FROM report_snapshot LIMIT 0',
    ).all();
    db.exec(schema.replace('CREATE TABLE', 'CREATE TABLE IF NOT EXISTS'));
    if (
      !reportTraceReady(db) ||
      db.prepare("PRAGMA foreign_key_check('report_snapshot_trace')").all().length
    )
      throw new Error('Incompatible report trace storage.');
  }).immediate();
}
