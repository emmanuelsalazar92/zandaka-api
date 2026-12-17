import type { Database } from 'better-sqlite3';

const schema = `CREATE TABLE budget_income_reserve (
  plan_id TEXT PRIMARY KEY NOT NULL REFERENCES budget_plan(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision > 0),
  annotations_json TEXT NOT NULL
)`;
const normalize = (sql: string) => sql.replace(/\bIF NOT EXISTS\b/gi, '').replace(/[\s;]/g, '');

export function budgetIncomeReserveReady(db: Database) {
  const table = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='budget_income_reserve'")
    .get() as { sql: string } | undefined;
  return (
    !!table &&
    normalize(table.sql) === normalize(schema) &&
    !db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='trigger' AND tbl_name='budget_income_reserve'",
      )
      .get()
  );
}

export function installBudgetIncomeReserve(db: Database) {
  db.transaction(() => {
    db.exec(schema.replace('CREATE TABLE', 'CREATE TABLE IF NOT EXISTS'));
    if (
      !budgetIncomeReserveReady(db) ||
      db.prepare("PRAGMA foreign_key_check('budget_income_reserve')").all().length
    )
      throw new Error('Incompatible budget income reserve storage.');
  }).immediate();
}
