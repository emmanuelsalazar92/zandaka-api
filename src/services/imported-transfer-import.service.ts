import { createHash } from 'node:crypto';
import db from '../db/db';
import { importedTransferImportReady } from '../db/imported-transfer-import';
import { importedTransferLinksReady } from '../db/imported-transfer-link';
import {
  findDraftTransferMatches,
  findImportDuplicateRows,
  ImportedTransferLinkError,
  type DraftTransferSide,
} from '../repositories/imported-transfer-link.repo';
import { TransactionService } from './transaction.service';
import { assertMoney } from '../utils/money';

type ImportIntent = DraftTransferSide & {
  requestId: string;
  description: string;
  sourceAmountText?: string;
  sourceReference?: string;
  bankFormat: 'grupo-mutual' | 'bac-credomatic';
  allowSimilar?: boolean;
};

function requireStorage() {
  if (!importedTransferLinksReady(db) || !importedTransferImportReady(db))
    throw new ImportedTransferLinkError(
      'FEATURE_NOT_READY',
      'Transfer import storage is unavailable',
    );
}

function validateDraft(draft: DraftTransferSide) {
  assertMoney(draft.amount, draft.currency);
  const owned = db
    .prepare(
      `
    SELECT 1 FROM account a
    JOIN account_envelope e ON e.account_id = a.id
    JOIN category c ON c.id = e.category_id AND c.user_id = a.user_id
    WHERE a.id = @accountId AND e.id = @envelopeId AND a.user_id = @userId
      AND a.currency = @currency AND a.is_active = 1 AND e.is_active = 1 AND c.is_active = 1
  `,
    )
    .get(draft);
  if (!owned) throw new ImportedTransferLinkError('NOT_FOUND', 'Account or envelope unavailable');
}

export function previewTransferImport(draft: DraftTransferSide) {
  return db.transaction(() => {
    requireStorage();
    validateDraft(draft);
    return {
      counterparts: findDraftTransferMatches(draft),
      similar: findImportDuplicateRows(draft),
    };
  })();
}

export function postTransferImport(draft: ImportIntent) {
  return db
    .transaction(() => {
      requireStorage();
      const hash = createHash('sha256')
        .update(
          JSON.stringify([
            draft.date,
            draft.type,
            draft.currency,
            draft.amount,
            draft.accountId,
            draft.envelopeId,
            draft.description,
            draft.sourceAmountText ?? null,
            draft.bankFormat,
            draft.sourceReference ?? null,
          ]),
        )
        .digest('hex');
      const previous = db
        .prepare(
          `
      SELECT transaction_id, payload_hash FROM imported_transfer_import WHERE user_id = ? AND request_id = ?
    `,
        )
        .get(draft.userId, draft.requestId) as
        | { transaction_id: number; payload_hash: string }
        | undefined;
      if (previous) {
        if (previous.payload_hash !== hash)
          throw new ImportedTransferLinkError('CONFLICT', 'Import request has different details');
        return { id: previous.transaction_id };
      }
      validateDraft(draft);
      if (!draft.allowSimilar && findImportDuplicateRows(draft).length) {
        throw new ImportedTransferLinkError(
          'CONFLICT',
          'Review similar movements before importing',
        );
      }
      const { transaction } = new TransactionService().create({
        userId: draft.userId,
        date: draft.date,
        description: draft.description,
        type: draft.type,
        lines: [
          {
            accountId: draft.accountId,
            envelopeId: draft.envelopeId,
            amount: draft.amount,
            sourceAmountText: draft.sourceAmountText,
          },
        ],
      });
      db.prepare(
        `INSERT INTO imported_transfer_import
      (transaction_id, user_id, request_id, payload_hash, bank_format, source_reference) VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        transaction.id,
        draft.userId,
        draft.requestId,
        hash,
        draft.bankFormat,
        draft.sourceReference ?? null,
      );
      return { id: transaction.id };
    })
    .immediate();
}
