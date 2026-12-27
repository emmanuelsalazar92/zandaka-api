import { Request, Response } from 'express';
import db from '../db/db';
import { correctionsEnabled } from '../middlewares/correction-access';
import { correctionRevision } from '../services/transaction-correction';
import { TransactionService } from '../services/transaction.service';
import {
  postTransferImport,
  previewTransferImport,
} from '../services/imported-transfer-import.service';
import { MoneyError } from '../utils/money';
import {
  confirmImportedTransferLink,
  findImportedTransferCandidates,
  ImportedTransferLinkError,
  unlinkImportedTransferLink,
} from '../repositories/imported-transfer-link.repo';
import {
  confirmImportedTransferLinkSchema,
  getImportedTransferCandidatesSchema,
  getTransactionDetailSchema,
  getTransactionsSchema,
  postTransferImportSchema,
  previewTransferImportSchema,
  unlinkImportedTransferLinkSchema,
} from '../validators/transaction.validator';

const service = new TransactionService();

function sendLinkResult(res: Response, action: () => unknown) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    return res.json(action());
  } catch (error) {
    if (error instanceof ImportedTransferLinkError || error instanceof MoneyError) throw error;
    if (
      typeof error === 'object' &&
      error &&
      'code' in error &&
      ['VALIDATION_ERROR', 'NOT_FOUND', 'INACTIVE_RESOURCE'].includes(String(error.code))
    )
      throw error;
    throw {
      code: 'INTERNAL_ERROR',
      message: 'Could not process the imported transfer link request',
    };
  }
}

export class TransactionController {
  static previewTransferImport(req: Request, res: Response) {
    const { body } = previewTransferImportSchema.parse({ body: req.body });
    return sendLinkResult(res, () => previewTransferImport(body));
  }

  static postTransferImport(req: Request, res: Response) {
    const { body } = postTransferImportSchema.parse({ body: req.body });
    return sendLinkResult(res, () => postTransferImport(body));
  }

  static importedTransferCandidates(req: Request, res: Response) {
    const { params, query } = getImportedTransferCandidatesSchema.parse({
      params: req.params,
      query: req.query,
    });
    return sendLinkResult(res, () => findImportedTransferCandidates(params.id, query));
  }

  static confirmImportedTransfer(req: Request, res: Response) {
    const { body } = confirmImportedTransferLinkSchema.parse({ body: req.body });
    return sendLinkResult(res, () => confirmImportedTransferLink(body));
  }

  static unlinkImportedTransfer(req: Request, res: Response) {
    const { body, params } = unlinkImportedTransferLinkSchema.parse({
      body: req.body,
      params: req.params,
    });
    return sendLinkResult(res, () => unlinkImportedTransferLink(params.linkId, body.userId));
  }

  static detail(req: Request, res: Response) {
    const { params, query } = getTransactionDetailSchema.parse({
      params: req.params,
      query: req.query,
    });
    const detail = db.transaction(() => {
      const entry = service.findDetail(params.id, query.userId);
      return entry && correctionsEnabled(query.userId)
        ? { ...entry, correction: { available: true, revision: correctionRevision(params.id) } }
        : entry;
    })();
    res.setHeader('Cache-Control', 'no-store');
    if (!detail) {
      return res
        .status(404)
        .json({ error: { code: 'NOT_FOUND', message: 'Transaction not found' } });
    }
    return res.json(detail);
  }

  static create(req: Request, res: Response) {
    const data = req.body;
    const result = service.create(data);
    res.status(201).json(result);
  }

  static list(req: Request, res: Response) {
    const { query } = getTransactionsSchema.parse({ query: req.query });
    const amountMinProvided = Object.prototype.hasOwnProperty.call(req.query, 'amountMin');
    const amountMaxProvided = Object.prototype.hasOwnProperty.call(req.query, 'amountMax');
    const applyAmountFilter = amountMinProvided || amountMaxProvided;

    if (query.from && query.to && query.from > query.to) {
      throw {
        code: 'VALIDATION_ERROR',
        message: 'Invalid date range',
        details: [{ field: 'from', message: 'from must be <= to' }],
      };
    }

    if (applyAmountFilter && query.amountMax !== undefined && query.amountMin > query.amountMax) {
      throw {
        code: 'VALIDATION_ERROR',
        message: 'Invalid amount range',
        details: [{ field: 'amountMin', message: 'amountMin must be <= amountMax' }],
      };
    }

    const transactions = service.findWithFilters({
      userId: query.userId,
      from: query.from,
      to: query.to,
      type: query.type === 'ALL' ? undefined : query.type,
      accountId: query.accountId,
      categoryId: query.categoryId,
      accountEnvelopeId: query.accountEnvelopeId,
      q: query.q,
      amountMin: applyAmountFilter ? query.amountMin : undefined,
      amountMax: amountMaxProvided ? query.amountMax : undefined,
      page: query.page,
      pageSize: query.pageSize,
      sortBy: query.sortBy,
      sortDir: query.sortDir,
    });

    res.json(transactions);
  }
}
