import { createHash } from 'node:crypto';
import { z } from 'zod';
import db from '../db/db';
import { correctionsReady } from '../db/transaction-correction';
import { moneyStatement } from '../db/money-statement';
import { TransactionRepository } from '../repositories/transaction.repo';
import { assertLedgerCapacity } from '../repositories/ledger-money';
import { assertMoney, subtractMoney, sumMoney } from '../utils/money';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const changeSchema = z.strictObject({
  requestId: z.uuidv4(),
  revision: z.number().int().nonnegative().safe(),
  description: z.string().trim().min(1).max(1000),
  amount: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/),
  reason: z.string().trim().min(1).max(500),
});
type Change = z.infer<typeof changeSchema>;
type Owner = { userId: number; actor: string };
export class CorrectionError extends Error {}
function requireChange(ok: unknown, code: string): asserts ok {
  if (!ok) throw new CorrectionError(code);
}
const repo = new TransactionRepository();

function current(id: number, userId: number) {
  const transaction = repo.findById(id);
  requireChange(transaction?.user_id === userId, 'NOT_FOUND');
  return transaction;
}

export function correctionRevision(id: number) {
  const row = db
    .prepare('SELECT MAX(id) AS revision FROM transaction_correction WHERE transaction_id=?')
    .get(id) as { revision: number | null };
  return row.revision ?? 0;
}

export function correctionHistory(id: number, userId: number) {
  current(id, userId);
  const rows = db
    .prepare(
      'SELECT receipt_json FROM transaction_correction WHERE transaction_id=? AND user_id=? ORDER BY id DESC',
    )
    .all(id, userId) as { receipt_json: string }[];
  return rows.map((r) => JSON.parse(r.receipt_json));
}

// Optional modules are installed separately. Never ignore an unreadable reference table.
const references = {
  imported_transfer_link: 'outflow_id=@id OR inflow_id=@id',
  imported_transfer_import: 'transaction_id=@id',
  project_transaction_line:
    'transaction_line_id IN (SELECT id FROM transaction_line WHERE transaction_id=@id)',
  subscription_charge:
    'transaction_line_id IN (SELECT id FROM transaction_line WHERE transaction_id=@id)',
  budget_month_start: 'movement_id=@id OR second_movement_id=@id',
  budget_plan:
    "EXISTS (SELECT 1 FROM json_tree(receipt_json) WHERE key='transactionId' AND value=@id)",
  budget_income_reserve:
    "EXISTS (SELECT 1 FROM json_tree(annotations_json) WHERE key='transactionId' AND value=@id)",
};
function checkReferences(id: number) {
  const tables = new Set(
    (
      db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all() as { name: string }[]
    ).map((row) => row.name),
  );
  for (const [table, where] of Object.entries(references)) {
    if (tables.has(table))
      requireChange(
        !db.prepare(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`).get({ id }),
        'REFERENCED',
      );
  }
}

function prepare(id: number, owner: Owner, change: Change) {
  const transaction = current(id, owner.userId);
  requireChange(z.iso.date().safeParse(transaction.date).success, 'UNSUPPORTED');
  requireChange(change.revision === correctionRevision(id), 'STALE');
  checkReferences(id);
  const lines = repo.findLinesByTransactionId(id).sort((a, b) => a.id - b.id);
  const type = transaction.type;
  requireChange(
    type === 'TRANSFER'
      ? lines.length === 2 &&
          lines[0].envelope_id !== lines[1].envelope_id &&
          sumMoney(lines.map((l) => l.amount)) === 0
      : (type === 'INCOME' || type === 'EXPENSE') &&
          lines.length === 1 &&
          (type === 'INCOME' ? lines[0].amount > 0 : lines[0].amount < 0),
    'UNSUPPORTED',
  );
  const effects = lines.map((line) => {
    const account = db
      .prepare(
        `SELECT a.currency FROM account a
      JOIN account_envelope e ON e.account_id=a.id
      JOIN category c ON c.id=e.category_id AND c.user_id=a.user_id
      JOIN institution i ON i.id=a.institution_id AND i.user_id=a.user_id
      WHERE a.user_id=? AND a.id=? AND e.id=? AND a.is_active=1 AND e.is_active=1 AND c.is_active=1 AND i.is_active=1`,
      )
      .get(owner.userId, line.account_id, line.envelope_id) as { currency: string } | undefined;
    requireChange(account && ['USD', 'CRC'].includes(account.currency), 'UNSUPPORTED');
    requireChange(
      !db
        .prepare(
          "SELECT 1 FROM reconciliation WHERE account_id=? AND date>=? AND (is_active=1 OR status<>'IGNORED') LIMIT 1",
        )
        .get(line.account_id, transaction.date),
      'RECONCILED',
    );
    const before = assertMoney(line.amount, account.currency);
    const amount = assertMoney(change.amount, account.currency);
    requireChange(before !== 0 && amount > 0, 'INVALID_AMOUNT');
    const after = before < 0 ? -amount : amount;
    return {
      lineId: line.id,
      accountId: line.account_id,
      envelopeId: line.envelope_id,
      currency: account.currency,
      before,
      after,
      delta: subtractMoney(after, before),
    };
  });
  requireChange(
    effects.every((e) => e.currency === effects[0].currency),
    'UNSUPPORTED',
  );
  requireChange(
    change.description !== transaction.description || effects.some((e) => e.delta !== 0),
    'NO_CHANGE',
  );
  assertLedgerCapacity(effects.map((e) => ({ ...e, amount: e.delta })));
  const impact = {
    transactionId: id,
    date: transaction.date,
    actor: owner.actor,
    reason: change.reason,
    requestId: change.requestId,
    before: transaction.description ?? '',
    after: change.description,
    effects,
  };
  const preview = {
    ...impact,
    confirmation: hash({ impact, revision: change.revision, userId: owner.userId }),
  };
  return { preview, original: { transaction, lines } };
}

export function previewCorrection(id: number, owner: Owner, change: Change) {
  return db.transaction(() => prepare(id, owner, change).preview)();
}

export function applyCorrection(id: number, owner: Owner, change: Change, confirmation: string) {
  const intent = hash({ id, owner, change, confirmation });
  return db
    .transaction(() => {
      const existing = db
        .prepare('SELECT intent_hash,receipt_json FROM transaction_correction WHERE request_id=?')
        .get(change.requestId) as { intent_hash: string; receipt_json: string } | undefined;
      if (existing) {
        requireChange(existing.intent_hash === intent, 'CONFLICT');
        return JSON.parse(existing.receipt_json);
      }
      const { preview, original } = prepare(id, owner, change);
      requireChange(confirmation === preview.confirmation, 'STALE');
      const receipt = { ...preview, appliedAt: new Date().toISOString() };
      db.prepare(
        'INSERT INTO transaction_correction(transaction_id,user_id,request_id,intent_hash,original_json,receipt_json) VALUES(?,?,?,?,?,?)',
      ).run(
        id,
        owner.userId,
        change.requestId,
        intent,
        JSON.stringify(original),
        JSON.stringify(receipt),
      );
      requireChange(
        db
          .prepare(
            'UPDATE transactions SET description=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?',
          )
          .run(change.description, id, owner.userId).changes === 1,
        'STALE',
      );
      for (const e of preview.effects) {
        if (e.delta === 0) continue;
        requireChange(
          moneyStatement(
            'UPDATE transaction_line SET amount=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND transaction_id=?',
          ).run(e.after, e.lineId, id).changes === 1,
          'STALE',
        );
        requireChange(repo.findLineById(e.lineId)?.amount === e.after, 'INVALID_AMOUNT');
      }
      return receipt;
    })
    .immediate();
}

// The idempotency contract of the original transfer predates any correction.
export function originalTransfer(id: number, userId: number) {
  if (!correctionsReady(db)) return null;
  const row = db
    .prepare(
      'SELECT original_json FROM transaction_correction WHERE transaction_id=? AND user_id=? ORDER BY id LIMIT 1',
    )
    .get(id, userId) as { original_json: string } | undefined;
  return row
    ? (JSON.parse(row.original_json) as ReturnType<TransactionRepository['create']>)
    : null;
}
