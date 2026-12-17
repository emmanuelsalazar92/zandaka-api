import { moneyStatement } from '../db/money-statement';
import db from '../db/db';
import { importedTransferCounterpart } from '../db/transaction-classification';
import { importedTransferPending } from '../db/imported-transfer-import';
import { Transaction, TransactionLine } from '../types';
import { assertLedgerCapacity } from './ledger-money';

export class TransactionRepository {
  create(
    userId: number,
    date: string,
    description: string,
    type: 'INCOME' | 'EXPENSE' | 'TRANSFER' | 'ADJUSTMENT',
    lines: Array<{
      accountId: number;
      envelopeId: number;
      amount: number;
      sourceAmountText?: string;
    }>,
  ): { transaction: Transaction; lines: TransactionLine[] } {
    const insertTransaction = moneyStatement(`
      INSERT INTO transactions (user_id, date, description, type)
      VALUES (?, ?, ?, ?)
    `);

    // Optional provenance column exists only on some installations. Do not add
    // it or require a schema migration in order to post a monetary operation.
    const hasSourceText = (
      db.prepare('PRAGMA table_info(transaction_line)').all() as Array<{ name: string }>
    ).some((column) => column.name === 'source_amount_text');
    const insertLine = moneyStatement(
      hasSourceText
        ? `INSERT INTO transaction_line (transaction_id, account_id, envelope_id, amount, source_amount_text)
           VALUES (?, ?, ?, ?, ?)`
        : `INSERT INTO transaction_line (transaction_id, account_id, envelope_id, amount)
           VALUES (?, ?, ?, ?)`,
    );

    const transaction = db.transaction(() => {
      assertLedgerCapacity(lines);
      const txResult = insertTransaction.run(userId, date, description, type);
      const transactionId = txResult.lastInsertRowid as number;

      const createdLines: TransactionLine[] = [];
      for (const line of lines) {
        const values: unknown[] = [transactionId, line.accountId, line.envelopeId, line.amount];
        if (hasSourceText) values.push(line.sourceAmountText ?? null);
        const lineResult = insertLine.run(...values);
        createdLines.push(this.findLineById(lineResult.lastInsertRowid as number)!);
      }

      const transaction = this.findById(transactionId)!;
      return { transaction, lines: createdLines };
    });

    return transaction();
  }

  findById(id: number): Transaction | null {
    const stmt = moneyStatement('SELECT * FROM transactions WHERE id = ?');
    return stmt.get(id) as Transaction | null;
  }

  findLinesByTransactionId(transactionId: number): TransactionLine[] {
    const stmt = moneyStatement('SELECT * FROM transaction_line WHERE transaction_id = ?');
    return stmt.all(transactionId) as TransactionLine[];
  }

  findLineById(id: number): TransactionLine | null {
    const stmt = moneyStatement('SELECT * FROM transaction_line WHERE id = ?');
    return stmt.get(id) as TransactionLine | null;
  }

  findWithFilters(params: {
    userId: number;
    from?: string;
    to?: string;
    type?: 'INCOME' | 'EXPENSE' | 'TRANSFER' | 'ADJUSTMENT';
    accountId?: number;
    categoryId?: number;
    accountEnvelopeId?: number;
    q?: string;
    amountMin?: number;
    amountMax?: number;
    page: number;
    pageSize: number;
    sortBy: 'date' | 'amount' | 'createdAt';
    sortDir: 'asc' | 'desc';
  }): {
    data: Array<
      Transaction & {
        amount: number;
        imported_transfer_counterpart_id?: number;
        imported_transfer_pending?: true;
        account_currency?: string | null;
        lines: Array<
          TransactionLine & {
            account_name?: string | null;
            account_currency?: string | null;
            category_id?: number | null;
            category_name?: string | null;
          }
        >;
      }
    >;
    meta: {
      page: number;
      pageSize: number;
      totalItems: number;
      totalPages: number;
      hasNextPage: boolean;
      hasPrevPage: boolean;
    };
  } {
    const exactEnvelope = params.accountEnvelopeId !== undefined;
    const scopeCte = exactEnvelope ? 'selected_envelope AS (SELECT CAST(? AS INTEGER) AS id),' : '';
    const envelopeCondition = (alias: string) =>
      exactEnvelope ? `${alias}.id = (SELECT id FROM selected_envelope)` : `${alias}.is_active = 1`;
    const exactExpenseDebit = (alias: string) =>
      exactEnvelope && params.type === 'EXPENSE' ? `AND decimal_cmp(${alias}.amount, '0') < 0` : '';
    const exactAccount = exactEnvelope ? 'AND ae.account_id=tl.account_id' : '';
    const conditions: string[] = [
      't.user_id = ?',
      `EXISTS (
        SELECT 1
        FROM transaction_line tl_active
        JOIN account_envelope ae_active ON tl_active.envelope_id = ae_active.id
        WHERE tl_active.transaction_id = t.id AND ${envelopeCondition('ae_active')}
          ${exactExpenseDebit('tl_active')}
          ${
            exactEnvelope
              ? `AND ae_active.account_id = tl_active.account_id
            AND EXISTS (SELECT 1 FROM account a JOIN category c ON c.id=ae_active.category_id
              WHERE a.id=tl_active.account_id AND a.user_id=t.user_id AND c.user_id=t.user_id)`
              : ''
          }
      )`,
    ];
    const values: unknown[] = exactEnvelope
      ? [params.accountEnvelopeId, params.userId]
      : [params.userId];

    if (params.from) {
      conditions.push('t.date >= ?');
      values.push(params.from);
    }
    if (params.to) {
      conditions.push('t.date <= ?');
      values.push(params.to);
    }
    const counterpart = importedTransferCounterpart(db);
    if (params.type) {
      conditions.push(`CASE WHEN (${counterpart}) IS NOT NULL THEN 'TRANSFER' ELSE t.type END = ?`);
      values.push(params.type);
    }
    if (params.q) {
      conditions.push('LOWER(t.description) LIKE ?');
      values.push(`%${params.q.toLowerCase()}%`);
    }
    if (params.accountId) {
      conditions.push(
        `EXISTS (
          SELECT 1
          FROM transaction_line tl_acc
          JOIN account_envelope ae_acc ON tl_acc.envelope_id = ae_acc.id
          WHERE tl_acc.transaction_id = t.id
            AND tl_acc.account_id = ?
            AND ${envelopeCondition('ae_acc')}
        )`,
      );
      values.push(params.accountId);
    }
    if (params.categoryId) {
      conditions.push(
        `EXISTS (
          SELECT 1
          FROM transaction_line tl_cat
          JOIN account_envelope ae ON tl_cat.envelope_id = ae.id
          WHERE tl_cat.transaction_id = t.id
            AND ae.category_id = ?
            AND ${envelopeCondition('ae')}
        )`,
      );
      values.push(params.categoryId);
    }
    if (params.amountMin !== undefined) {
      conditions.push('decimal_cmp(IFNULL(tt.total_amount, 0), ?) >= 0');
      values.push(params.amountMin);
    }
    if (params.amountMax !== undefined) {
      conditions.push('decimal_cmp(IFNULL(tt.total_amount, 0), ?) <= 0');
      values.push(params.amountMax);
    }

    const sortColumnMap: Record<typeof params.sortBy, string> = {
      date: 't.date',
      amount: 'CAST(tt.total_amount AS REAL)',
      createdAt: 't.created_at',
    };
    const sortColumn = sortColumnMap[params.sortBy];
    const sortDir = params.sortDir.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const baseWhere = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countQuery = `
      WITH ${scopeCte} totals AS (
        SELECT tl.transaction_id, decimal_sum(tl.amount) AS total_amount
        FROM transaction_line tl
        JOIN account_envelope ae ON tl.envelope_id = ae.id
        WHERE ${envelopeCondition('ae')} ${exactExpenseDebit('tl')} ${exactAccount}
        GROUP BY tl.transaction_id
      )
      SELECT COUNT(DISTINCT t.id) AS total
      FROM transactions t
      LEFT JOIN totals tt ON tt.transaction_id = t.id
      ${baseWhere}
    `;

    const totalItems = (moneyStatement(countQuery).get(...values) as any)?.total ?? 0;
    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / params.pageSize);
    const offset = (params.page - 1) * params.pageSize;

    const dataQuery = `
      WITH ${scopeCte} totals AS (
        SELECT tl.transaction_id, decimal_sum(tl.amount) AS total_amount
        FROM transaction_line tl
        JOIN account_envelope ae ON tl.envelope_id = ae.id
        WHERE ${envelopeCondition('ae')} ${exactExpenseDebit('tl')} ${exactAccount}
        GROUP BY tl.transaction_id
      ),
      filtered AS (
        SELECT t.id
        FROM transactions t
        LEFT JOIN totals tt ON tt.transaction_id = t.id
        ${baseWhere}
        ORDER BY ${sortColumn} ${sortDir}, t.id DESC
        LIMIT ? OFFSET ?
      )
      SELECT t.*,
             (${counterpart}) AS imported_transfer_counterpart_id,
             (${importedTransferPending(db)}) AS imported_transfer_pending,
             tt.total_amount,
             tl.id as line_id,
             tl.account_id,
             tl.created_at as line_created_at,
             tl.updated_at as line_updated_at,
             a.name as account_name,
             a.currency as account_currency,
             tl.envelope_id,
             ae.category_id,
             c.name as category_name,
             tl.amount
      FROM transactions t
      JOIN filtered f ON t.id = f.id
      LEFT JOIN totals tt ON tt.transaction_id = t.id
      JOIN transaction_line tl ON t.id = tl.transaction_id
      LEFT JOIN account a ON tl.account_id = a.id
      JOIN account_envelope ae ON tl.envelope_id = ae.id AND ${envelopeCondition('ae')}
        ${exactExpenseDebit('tl')} ${exactAccount}
      LEFT JOIN category c ON ae.category_id = c.id
      ORDER BY ${sortColumn} ${sortDir}, t.id DESC, tl.id ASC
    `;

    const rows = moneyStatement(dataQuery).all(...values, params.pageSize, offset) as any[];

    const transactionMap = new Map<
      number,
      Transaction & {
        amount: number;
        imported_transfer_counterpart_id?: number;
        imported_transfer_pending?: true;
        account_currency?: string | null;
        lines: Array<
          TransactionLine & {
            account_name?: string | null;
            account_currency?: string | null;
            category_id?: number | null;
            category_name?: string | null;
          }
        >;
      }
    >();

    for (const row of rows) {
      if (!transactionMap.has(row.id)) {
        transactionMap.set(row.id, {
          id: row.id,
          user_id: row.user_id,
          date: row.date,
          description: row.description,
          type: row.type,
          ...(row.imported_transfer_counterpart_id !== null && {
            imported_transfer_counterpart_id: row.imported_transfer_counterpart_id,
          }),
          ...(row.imported_transfer_pending &&
            row.imported_transfer_counterpart_id === null && {
              imported_transfer_pending: true,
            }),
          created_at: row.created_at,
          updated_at: row.updated_at,
          amount: row.total_amount ?? 0,
          account_currency: row.account_currency ?? null,
          lines: [],
        });
      }
      if (row.line_id) {
        transactionMap.get(row.id)!.lines.push({
          id: row.line_id,
          transaction_id: row.id,
          account_id: row.account_id,
          envelope_id: row.envelope_id,
          amount: row.amount,
          created_at: row.line_created_at,
          updated_at: row.line_updated_at,
          account_name: row.account_name ?? null,
          account_currency: row.account_currency ?? null,
          category_id: row.category_id ?? null,
          category_name: row.category_name ?? null,
        });
      }
    }

    return {
      data: Array.from(transactionMap.values()),
      meta: {
        page: params.page,
        pageSize: params.pageSize,
        totalItems,
        totalPages,
        hasNextPage: totalPages > 0 && params.page < totalPages,
        hasPrevPage: totalPages > 0 && params.page > 1,
      },
    };
  }
}
