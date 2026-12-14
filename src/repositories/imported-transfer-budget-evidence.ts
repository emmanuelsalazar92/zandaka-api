import type { Database } from 'better-sqlite3';

type Movement = { id: number; lineId: number };

/** Testing can already contain evidence tables from the budget-cycle branch. */
export function hasBudgetEvidence(db: Database, userId: number, from: Movement, to: Movement) {
  const installed = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  const params = {
    userId,
    outflowId: from.id,
    inflowId: to.id,
    debitId: from.lineId,
    creditId: to.lineId,
  };
  const references = [
    [
      'budget_month_start',
      `
      SELECT 1 FROM budget_month_start x JOIN budget_plan b ON b.id = x.plan_id
      WHERE b.user_id = @userId AND (x.movement_id IN (@outflowId, @inflowId)
        OR x.second_movement_id IN (@outflowId, @inflowId)) LIMIT 1`,
    ],
    [
      'subscription_charge',
      `
      SELECT 1 FROM subscription_charge x JOIN budget_plan b ON b.id = x.plan_id
      WHERE b.user_id = @userId AND x.transaction_line_id IN (@debitId, @creditId) LIMIT 1`,
    ],
    [
      'budget_income_reserve',
      `
      SELECT 1 FROM budget_income_reserve x
      JOIN budget_plan b ON b.id = x.plan_id
      JOIN json_each(x.annotations_json) annotation
      LEFT JOIN json_each(annotation.value, '$.events') event
      WHERE b.user_id = @userId AND (
        json_extract(annotation.value, '$.origin.lineId') IN (@debitId, @creditId)
        OR json_extract(event.value, '$.debit.lineId') IN (@debitId, @creditId)
        OR json_extract(event.value, '$.credit.lineId') IN (@debitId, @creditId)
      ) LIMIT 1`,
    ],
  ];
  return references.some(([table, query]) => installed.get(table) && db.prepare(query).get(params));
}
