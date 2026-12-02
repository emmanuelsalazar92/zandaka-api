import db from '../db/db';
import { decimal } from '../utils/money';
import type { BudgetPlanService } from './budget-plan.service';
import { budgetPlanTracking } from './budget-plan-tracking';

type Plan = ReturnType<BudgetPlanService['get']>;
type Currency = 'CRC' | 'USD';
type Account = { id: number; name: string; currency: Currency };
type Envelope = {
  accountId: number;
  accountName: string;
  envelopeId: number;
  categoryName: string;
  currency: Currency;
  amount: string;
};

function scoped<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    // A failed read must remain visible as unavailable evidence.
    return null;
  }
}

function accountsAt(userId: number, cutoff: string): Account[] {
  return db
    .prepare(
      `
    SELECT a.id,a.name,a.currency FROM account a
    WHERE a.user_id=? AND a.is_active=1 AND a.currency IN ('CRC','USD')
      AND (substr(a.created_at,1,10)<=? OR EXISTS(
        SELECT 1 FROM transaction_line tl
        JOIN transactions t ON t.id=tl.transaction_id AND t.user_id=a.user_id
        WHERE tl.account_id=a.id AND t.date<=?
      ))
    ORDER BY a.name,a.id
  `,
    )
    .all(userId, cutoff, cutoff) as Account[];
}

function balancesAt(userId: number, cutoff: string, accounts: Account[]) {
  const ids = JSON.stringify(accounts.map((account) => account.id));
  const totals = db
    .prepare(
      `
    SELECT tl.account_id AS accountId,a.name AS accountName,e.id AS envelopeId,c.name AS categoryName,a.currency,
      decimal_sum(tl.amount) AS amount,MAX(t.date) AS lastActivity
    FROM json_each(?) included
    JOIN account a ON a.id=included.value
    JOIN transaction_line tl ON tl.account_id=a.id
    JOIN transactions t ON t.id=tl.transaction_id AND t.user_id=a.user_id
    LEFT JOIN account_envelope e ON e.id=tl.envelope_id AND e.account_id=a.id
    LEFT JOIN category c ON c.id=e.category_id AND c.user_id=a.user_id
    WHERE t.user_id=? AND t.date<=?
    GROUP BY a.id,e.id,c.name,a.currency
    ORDER BY a.id,c.name,e.id
  `,
    )
    .all(ids, userId, cutoff) as Array<
    (Envelope & { lastActivity: string }) | { envelopeId: null; categoryName: null }
  >;
  if (totals.some((row) => row.envelopeId === null || row.categoryName === null))
    throw new Error('Unresolved envelope on a cutoff ledger line');
  const currencies = new Map<Currency, ReturnType<typeof decimal>>();
  const accountAmounts = new Map<number, ReturnType<typeof decimal>>();
  const lastActivity = new Map<number, string>();
  for (const account of accounts) currencies.set(account.currency, decimal(0));
  const envelopes = (totals as Array<Envelope & { lastActivity: string }>).map(
    ({ lastActivity: date, ...row }) => {
      if (date > (lastActivity.get(row.accountId) ?? '')) lastActivity.set(row.accountId, date);
      return row;
    },
  );
  for (const row of envelopes) {
    currencies.set(row.currency, currencies.get(row.currency)!.plus(row.amount));
    accountAmounts.set(
      row.accountId,
      (accountAmounts.get(row.accountId) ?? decimal(0)).plus(row.amount),
    );
  }
  return {
    envelopes,
    accountAmounts,
    lastActivity,
    totals: [...currencies].map(([currency, amount]) => ({ currency, amount: amount.toFixed() })),
  };
}

function reconciliationsAt(
  userId: number,
  from: string,
  cutoff: string,
  accounts: Account[],
  balances: ReturnType<typeof balancesAt> | null,
) {
  const records = db
    .prepare(
      `
    WITH ordered AS (
      SELECT r.id, r.date, r.account_id AS accountId, r.status, r.real_balance AS realBalance,
        ROW_NUMBER() OVER (PARTITION BY r.account_id ORDER BY
          (r.status='OPEN' AND r.is_active=1) DESC,r.date DESC,r.created_at DESC,r.id DESC) AS rank
      FROM json_each(?) included
      JOIN account a ON a.id=included.value
      JOIN reconciliation r ON r.account_id=a.id
      WHERE a.user_id=? AND r.date<=?
        AND ((r.status='OPEN' AND r.is_active=1) OR (r.status<>'OPEN' AND r.date>=?))
    )
    SELECT id,date,accountId,status,realBalance FROM ordered WHERE rank=1
  `,
    )
    .all(JSON.stringify(accounts.map((account) => account.id)), userId, cutoff, from) as Array<{
    id: number;
    date: string;
    accountId: number;
    status: string;
    realBalance: string | number;
  }>;
  const byAccount = new Map(records.map((record) => [record.accountId, record]));
  return accounts.map((account) => {
    const record = byAccount.get(account.id);
    let status: 'open' | 'missing' | 'balanced' | 'unverified';
    if (record?.status === 'OPEN') status = 'open';
    else if (record?.status !== 'BALANCED') status = 'missing';
    else if (!balances) status = 'unverified';
    else if (
      (balances.lastActivity.get(account.id) ?? '') <= record.date &&
      decimal(record.realBalance).eq(balances.accountAmounts.get(account.id) ?? 0)
    )
      status = 'balanced';
    else status = 'missing';
    return { ...account, status, reconciliationId: record?.id ?? null, date: record?.date ?? null };
  });
}

function differences(plan: Plan, cutoff: string) {
  const tracking = budgetPlanTracking(plan, cutoff);
  const afterCutoff = tracking.fundingDate !== null && tracking.fundingDate > cutoff;
  const rows = tracking.rows.flatMap((row) => {
    const assigned = afterCutoff ? '0' : row.assigned;
    const planned = row.planned === null ? null : decimal(row.planned);
    const spent = decimal(row.spent);
    return [
      ...(row.hasPlan && (planned === null || assigned === null)
        ? [{ ...row, kind: 'unverified', amount: null }]
        : []),
      ...(planned && assigned !== null && planned.gt(assigned)
        ? [{ ...row, kind: 'unassigned', amount: planned.minus(assigned).toFixed() }]
        : []),
      ...(planned && spent.gt(planned)
        ? [{ ...row, kind: 'overspent', amount: spent.minus(planned).toFixed() }]
        : []),
      ...(!row.hasPlan && spent.gt(0) ? [{ ...row, kind: 'unplanned', amount: row.spent }] : []),
    ];
  });
  return {
    rows,
    unmappedCount: tracking.unmappedCount,
    unverified: tracking.fundingStatus === 'unverified',
    planIncomplete: plan.calculation.issues.length > 0,
  };
}

export function budgetPlanClose(plan: Plan, today: string) {
  const month = plan.document.month;
  const [year, number] = month.split('-').map(Number);
  const from = `${month}-01`;
  const to = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
  const state = today < from ? 'future' : today <= to ? 'in-progress' : 'past';
  const cutoff = state === 'future' ? null : today < to ? today : to;
  const accounts = cutoff ? scoped(() => accountsAt(plan.userId, cutoff)) : null;
  const balances =
    accounts && cutoff ? scoped(() => balancesAt(plan.userId, cutoff, accounts)) : null;
  return {
    planId: plan.id,
    month,
    from,
    to,
    cutoff,
    state,
    reviewedAt: new Date().toISOString(),
    balances: balances ? { totals: balances.totals, envelopes: balances.envelopes } : null,
    reconciliations:
      accounts && cutoff
        ? scoped(() => reconciliationsAt(plan.userId, from, cutoff, accounts, balances))
        : null,
    differences: cutoff ? scoped(() => differences(plan, cutoff)) : null,
  };
}
