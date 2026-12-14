import db from '../db/db';
import { importedTransferLinksReady } from '../db/imported-transfer-link';
import { tryDecimalInput } from '../utils/money';
import { importedTransferCounterpart } from '../db/transaction-classification';
import { budgetEvidencePredicate, hasBudgetEvidence } from './imported-transfer-budget-evidence';

interface SideLine {
  lineId: number;
  accountId: number;
  envelopeId: number;
  currency: 'CRC' | 'USD' | null;
  amount: number | string;
  source_amount_text?: string | null;
  accountName: string | null;
  categoryName: string | null;
}

interface Movement {
  id: number;
  date: string;
  description: string;
  type: string;
}

interface LinkRow {
  id: number;
  outflow_id: number;
  inflow_id: number;
  previous_link_id: number | null;
  linked_at: string;
  unlinked_at: string | null;
}

interface LinkRequest {
  userId: number;
  outflowId: number;
  inflowId: number;
  previousLinkId?: number | null;
}

type LinkErrorCode = 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'FEATURE_NOT_READY';

export class ImportedTransferLinkError extends Error {
  constructor(
    readonly code: LinkErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function findMovement(id: number, userId: number) {
  const movement = db
    .prepare(
      "SELECT id, date, COALESCE(description, '') AS description, type FROM transactions WHERE id = ? AND user_id = ?",
    )
    .get(id, userId) as Movement | undefined;
  if (!movement) return null;

  // The optional source_amount_text column is absent in older ledgers.
  const lines = db
    .prepare(
      `
      SELECT tl.*, tl.id AS lineId, tl.account_id AS accountId, tl.envelope_id AS envelopeId,
             CASE WHEN c.id IS NOT NULL THEN a.currency END AS currency,
             a.name AS accountName, c.name AS categoryName
      FROM transaction_line tl
      LEFT JOIN account a ON a.id = tl.account_id AND a.user_id = ?
      LEFT JOIN account_envelope ae ON ae.id = tl.envelope_id AND ae.account_id = a.id
      LEFT JOIN category c ON c.id = ae.category_id AND c.user_id = a.user_id
      WHERE tl.transaction_id = ?
      ORDER BY tl.id
      LIMIT 2
    `,
    )
    .all(userId, id) as SideLine[];
  const [line] = lines;
  if (lines.length !== 1 || (line.currency !== 'CRC' && line.currency !== 'USD')) {
    return { movement, side: null };
  }

  const amount = tryDecimalInput(String(line.amount), line.currency);
  if (!Number.isFinite(amount)) return { movement, side: null };
  return {
    movement,
    side: {
      ...movement,
      lineId: line.lineId,
      accountId: line.accountId,
      envelopeId: line.envelopeId,
      currency: line.currency,
      amount,
      sourceAmountText: line.source_amount_text ?? null,
      accountName: line.accountName,
      categoryName: line.categoryName,
    },
  };
}

function linkView(row: LinkRow, userId: number) {
  const outflow = findMovement(row.outflow_id, userId)?.side;
  const inflow = findMovement(row.inflow_id, userId)?.side;
  if (!outflow || !inflow) return null;

  return {
    id: row.id,
    previousLinkId: row.previous_link_id,
    state: row.unlinked_at === null ? ('linked' as const) : ('unlinked' as const),
    linkedAt: row.linked_at,
    unlinkedAt: row.unlinked_at,
    outflow,
    inflow,
  };
}

function requireLinkView(row: LinkRow, userId: number) {
  const view = linkView(row, userId);
  if (!view)
    throw new ImportedTransferLinkError('CONFLICT', 'Linked originals could not be verified');
  return view;
}

function requireStorage() {
  if (!importedTransferLinksReady(db)) {
    throw new ImportedTransferLinkError(
      'FEATURE_NOT_READY',
      'Imported transfer link storage is unavailable',
    );
  }
}

function findLink(id: number, userId: number) {
  return db
    .prepare('SELECT * FROM imported_transfer_link WHERE id = ? AND user_id = ?')
    .get(id, userId) as LinkRow | undefined;
}

export function findImportedTransferLink(movementId: number, userId: number) {
  if (!importedTransferLinksReady(db)) return { state: 'unavailable' as const };
  const row = db
    .prepare(
      `
      SELECT * FROM imported_transfer_link
      WHERE (outflow_id = @movementId OR inflow_id = @movementId) AND user_id = @userId
      ORDER BY unlinked_at IS NULL DESC, id DESC
      LIMIT 1
    `,
    )
    .get({ movementId, userId }) as LinkRow | undefined;

  if (!row) return { state: 'none' as const };
  return linkView(row, userId) ?? { state: 'unavailable' as const };
}

export function findImportedTransferCandidates(
  movementId: number,
  options: { userId: number; days: number; page: number; q: string },
) {
  return db.transaction(() => {
    requireStorage();
    const record = findMovement(movementId, options.userId);
    if (!record) throw new ImportedTransferLinkError('NOT_FOUND', 'Transaction not found');
    const anchor = record.side;
    const isOutflow = anchor?.type === 'EXPENSE' && anchor.amount < 0;
    if (!anchor || (!isOutflow && !(anchor.type === 'INCOME' && anchor.amount > 0))) {
      throw new ImportedTransferLinkError(
        'VALIDATION_ERROR',
        'Transaction cannot be matched as a transfer',
      );
    }

    const counterpart = importedTransferCounterpart(db);
    const budgetEvidence = budgetEvidencePredicate(db, 't.id', 'tl.id');
    const existing = db
      .prepare(
        `
      SELECT 1 FROM transactions t JOIN transaction_line tl ON tl.transaction_id = t.id
      WHERE t.id = @movementId AND t.user_id = @userId
        AND ((${counterpart}) IS NOT NULL OR (${budgetEvidence}))
    `,
      )
      .get({ movementId, userId: options.userId });
    if (existing) throw new ImportedTransferLinkError('CONFLICT', 'Transaction is already in use');

    return {
      anchor,
      ...searchOppositeLegs(
        { ...anchor, type: isOutflow ? 'EXPENSE' : 'INCOME', userId: options.userId },
        movementId,
        options,
      ),
    };
  })();
}

export type DraftTransferSide = {
  userId: number;
  date: string;
  accountId: number;
  envelopeId: number;
  currency: 'CRC' | 'USD';
  type: 'EXPENSE' | 'INCOME';
  amount: number;
};

export function findDraftTransferMatches(draft: DraftTransferSide) {
  return searchOppositeLegs(draft, null, { days: 5, page: 1, q: '' }).items;
}

export function findImportDuplicateRows(draft: DraftTransferSide) {
  return db
    .prepare(
      `
    SELECT t.id, t.date, COALESCE(t.description, '') AS description, t.type,
      tl.id AS lineId, tl.account_id AS accountId, tl.envelope_id AS envelopeId,
      a.name AS accountName, c.name AS categoryName, a.currency, @amount AS amount
    FROM transactions t JOIN transaction_line tl ON tl.transaction_id = t.id
    JOIN account a ON a.id = tl.account_id AND a.user_id = t.user_id
    LEFT JOIN account_envelope e ON e.id = tl.envelope_id AND e.account_id = a.id
    LEFT JOIN category c ON c.id = e.category_id AND c.user_id = t.user_id
    WHERE t.user_id = @userId AND t.type = @type AND t.date = @date
      AND tl.account_id = @accountId AND a.currency = @currency
      AND money_try_amount(tl.amount, a.currency) = @amount
      AND NOT EXISTS (
        SELECT 1 FROM transaction_line another WHERE another.transaction_id = t.id AND another.id <> tl.id
      )
    ORDER BY t.id DESC LIMIT 10
  `,
    )
    .all(draft);
}

function searchOppositeLegs(
  anchor: Pick<DraftTransferSide, 'userId' | 'date' | 'accountId' | 'currency' | 'type' | 'amount'>,
  movementId: number | null,
  options: { days: number; page: number; q: string },
) {
  const counterpart = importedTransferCounterpart(db);
  const budgetEvidence = budgetEvidencePredicate(db, 't.id', 'tl.id');
  const pageSize = 10;
  const isOutflow = anchor.type === 'EXPENSE';
  const outflow = isOutflow ? '@movementId' : 't.id';
  const inflow = isOutflow ? 't.id' : '@movementId';
  const rows = db
    .prepare(
      `
      SELECT t.id, t.date, COALESCE(t.description, '') AS description, t.type,
        tl.id AS lineId, tl.account_id AS accountId, tl.envelope_id AS envelopeId,
        a.name AS accountName, c.name AS categoryName, a.currency, @amount AS amount,
        (SELECT l.id FROM imported_transfer_link l WHERE l.user_id = @userId
          AND l.outflow_id = ${outflow} AND l.inflow_id = ${inflow} AND l.unlinked_at IS NOT NULL
          ORDER BY l.id DESC LIMIT 1) AS previousLinkId
      FROM transactions t
      JOIN transaction_line tl ON tl.transaction_id = t.id
      JOIN account a ON a.id = tl.account_id AND a.user_id = t.user_id
      JOIN account_envelope ae ON ae.id = tl.envelope_id AND ae.account_id = a.id
      JOIN category c ON c.id = ae.category_id AND c.user_id = t.user_id
      WHERE t.user_id = @userId AND t.type = @type
        AND t.date >= date(@day, @start) AND t.date < date(@day, @end, '+1 day')
        AND a.id <> @accountId AND a.currency = @currency
        AND money_try_amount(tl.amount, a.currency) = @amount
        AND NOT EXISTS (
          SELECT 1 FROM transaction_line another WHERE another.transaction_id = t.id AND another.id <> tl.id
        )
        AND (${counterpart}) IS NULL AND NOT (${budgetEvidence})
        AND (@q = '' OR instr(lower(COALESCE(t.description, '')), lower(@q)) > 0 OR CAST(t.id AS TEXT) = @q)
      ORDER BY abs(julianday(date(t.date)) - julianday(date(@day))), t.date, t.id
      LIMIT @limit OFFSET @offset
    `,
    )
    .all({
      movementId,
      userId: anchor.userId,
      type: isOutflow ? 'INCOME' : 'EXPENSE',
      day: anchor.date,
      start: `-${options.days} days`,
      end: `+${options.days} days`,
      accountId: anchor.accountId,
      currency: anchor.currency,
      amount: -anchor.amount,
      q: options.q,
      limit: pageSize + 1,
      offset: (options.page - 1) * pageSize,
    });
  return {
    items: rows.slice(0, pageSize),
    page: options.page,
    pageSize,
    hasNext: options.page < 100 && rows.length > pageSize,
  };
}

export function confirmImportedTransferLink(request: LinkRequest) {
  return db
    .transaction(() => {
      requireStorage();
      const { userId, outflowId, inflowId, previousLinkId = null } = request;
      const outflow = findMovement(outflowId, userId);
      const inflow = findMovement(inflowId, userId);
      if (!outflow || !inflow)
        throw new ImportedTransferLinkError('NOT_FOUND', 'Transaction not found');

      const pair = { userId, outflowId, inflowId, previousLinkId };
      const replay = db
        .prepare(
          `SELECT * FROM imported_transfer_link
        WHERE user_id = @userId AND outflow_id = @outflowId AND inflow_id = @inflowId
          AND previous_link_id IS @previousLinkId`,
        )
        .get(pair) as LinkRow | undefined;
      if (replay) return requireLinkView(replay, userId);

      const from = outflow.side;
      const to = inflow.side;
      if (
        !from ||
        !to ||
        from.type !== 'EXPENSE' ||
        to.type !== 'INCOME' ||
        from.accountId === to.accountId ||
        from.currency !== to.currency ||
        from.amount >= 0 ||
        to.amount !== -from.amount
      ) {
        throw new ImportedTransferLinkError(
          'VALIDATION_ERROR',
          'A single expense and income with exact opposite amounts, the same currency and different accounts are required',
        );
      }

      const latest = db
        .prepare(
          `SELECT id, unlinked_at FROM imported_transfer_link
        WHERE user_id = @userId AND outflow_id = @outflowId AND inflow_id = @inflowId
        ORDER BY id DESC LIMIT 1`,
        )
        .get(pair) as Pick<LinkRow, 'id' | 'unlinked_at'> | undefined;
      if ((latest?.id ?? null) !== previousLinkId || (latest && latest.unlinked_at === null)) {
        throw new ImportedTransferLinkError(
          'CONFLICT',
          'Transfer link has changed. Refresh before trying again',
        );
      }

      const active = db
        .prepare(
          `SELECT 1 FROM imported_transfer_link WHERE unlinked_at IS NULL
        AND (outflow_id IN (@outflowId, @inflowId) OR inflow_id IN (@outflowId, @inflowId)) LIMIT 1`,
        )
        .get(pair);
      if (active)
        throw new ImportedTransferLinkError(
          'CONFLICT',
          'A movement already belongs to an active transfer link',
        );

      if (hasBudgetEvidence(db, userId, from, to)) {
        throw new ImportedTransferLinkError(
          'CONFLICT',
          'A movement is already recorded as budget evidence',
        );
      }

      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO imported_transfer_link(user_id, outflow_id, inflow_id, previous_link_id, linked_at)
        VALUES (@userId, @outflowId, @inflowId, @previousLinkId, @linkedAt)`,
        )
        .run({ ...pair, linkedAt: new Date().toISOString() });
      const saved = findLink(Number(lastInsertRowid), userId);
      if (!saved) throw new Error('Could not read the saved transfer link');
      return requireLinkView(saved, userId);
    })
    .immediate();
}

export function unlinkImportedTransferLink(id: number, userId: number) {
  return db
    .transaction(() => {
      requireStorage();
      const row = findLink(id, userId);
      if (!row) throw new ImportedTransferLinkError('NOT_FOUND', 'Transfer link not found');
      if (row.unlinked_at === null) {
        row.unlinked_at = new Date().toISOString();
        db.prepare(
          'UPDATE imported_transfer_link SET unlinked_at = ? WHERE id = ? AND user_id = ?',
        ).run(row.unlinked_at, id, userId);
      }
      return requireLinkView(row, userId);
    })
    .immediate();
}
