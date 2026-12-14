import type { Database } from 'better-sqlite3';

type Movement = { id: number; lineId: number };

/** Testing can already contain evidence tables from the budget-cycle branch. */
export function hasBudgetEvidence(db: Database, userId: number, from: Movement, to: Movement) {
  const fromEvidence = budgetEvidencePredicate(db, '@outflowId', '@debitId');
  const toEvidence = budgetEvidencePredicate(db, '@inflowId', '@creditId');
  return Boolean(
    db.prepare(`SELECT 1 WHERE (${fromEvidence}) OR (${toEvidence})`).get({
      userId,
      outflowId: from.id,
      inflowId: to.id,
      debitId: from.lineId,
      creditId: to.lineId,
    }),
  );
}

/** These SQL expressions are supplied by repository callers, never by a request. */
export function budgetEvidencePredicate(db: Database, movement: string, line: string) {
  const installed = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  const references = [
    [
      'budget_month_start',
      `
      SELECT 1 FROM budget_month_start x JOIN budget_plan b ON b.id = x.plan_id
      WHERE b.user_id = @userId AND (x.movement_id = ${movement}
        OR x.second_movement_id = ${movement})`,
    ],
    [
      'subscription_charge',
      `
      SELECT 1 FROM subscription_charge x JOIN budget_plan b ON b.id = x.plan_id
      WHERE b.user_id = @userId AND x.transaction_line_id = ${line}`,
    ],
    [
      'budget_income_reserve',
      `
      SELECT 1 FROM budget_income_reserve x
      JOIN budget_plan b ON b.id = x.plan_id
      JOIN json_each(x.annotations_json) annotation
      LEFT JOIN json_each(annotation.value, '$.events') event
      WHERE b.user_id = @userId AND (
        json_extract(annotation.value, '$.origin.lineId') = ${line}
        OR json_extract(event.value, '$.debit.lineId') = ${line}
        OR json_extract(event.value, '$.credit.lineId') = ${line}
      )`,
    ],
  ];
  return (
    references
      .filter(([table]) => installed.get(table))
      .map(([, query]) => `EXISTS (${query})`)
      .join(' OR ') || '0'
  );
}
