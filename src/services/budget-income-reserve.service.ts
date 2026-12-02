import db from '../db/db';
import { budgetIncomeReserveReady } from '../db/budget-income-reserve';
import { TransactionDetailRepository } from '../repositories/transaction-detail.repo';
import type { TransactionDetail } from '../repositories/transaction-detail.repo';
import { decimal } from '../utils/money';
import {
  incomeReserveAnnotations,
  type IncomeReserveAnnotations,
} from '../validators/budget-income-reserve.validator';
import { BudgetPlanService } from './budget-plan.service';

type Plan = ReturnType<BudgetPlanService['get']>;
type Row = { revision: number; annotations_json: string };
type Annotation = IncomeReserveAnnotations[number];
type Ref = Annotation['origin'];
type Balance = { amount: ReturnType<typeof decimal>; accountName: string | null };

function invalid(detail: string): never {
  throw { code: 'VALIDATION_ERROR', message: detail, details: [{ field: 'annotations', detail }] };
}
function conflict(): never {
  throw { code: 'CONFLICT', message: 'The budget or income annotations changed; reload.' };
}

export class BudgetIncomeReserveService {
  private readonly plans = new BudgetPlanService();
  private readonly ledger = new TransactionDetailRepository();

  private current(id: string, userId: number) {
    const plan = this.plans.get(id, userId);
    if (!budgetIncomeReserveReady(db))
      throw { code: 'FEATURE_NOT_READY', message: 'Income reserve storage has not been prepared' };
    const row = db
      .prepare('SELECT revision,annotations_json FROM budget_income_reserve WHERE plan_id=?')
      .get(id) as Row | undefined;
    return {
      plan,
      row,
      annotations: row ? incomeReserveAnnotations.parse(JSON.parse(row.annotations_json)) : [],
    };
  }

  private project(plan: Plan, annotations: IncomeReserveAnnotations, strict: boolean) {
    const otherRows = db
      .prepare(
        `
      SELECT r.annotations_json FROM budget_income_reserve r
      JOIN budget_plan p ON p.id=r.plan_id
      WHERE p.user_id=? AND p.id<>?
    `,
      )
      .all(plan.userId, plan.id) as Pick<Row, 'annotations_json'>[];
    const originAmounts = new Map<number, ReturnType<typeof decimal>>();
    const usedEvents = new Set<number>();
    for (const row of otherRows) {
      for (const entry of incomeReserveAnnotations.parse(JSON.parse(row.annotations_json))) {
        originAmounts.set(
          entry.origin.lineId,
          (originAmounts.get(entry.origin.lineId) ?? decimal(0)).plus(entry.amount),
        );
        for (const event of entry.events) {
          usedEvents.add(event.debit.lineId);
          usedEvents.add(event.credit.lineId);
        }
      }
    }
    const cached = new Map<number, TransactionDetail | null>();
    const read = (ref: Ref) => {
      if (!cached.has(ref.transactionId))
        cached.set(ref.transactionId, this.ledger.findForUser(ref.transactionId, plan.userId));
      const transaction = cached.get(ref.transactionId);
      const line = transaction?.lines.find((item) => item.id === ref.lineId);
      if (!transaction || !line || line.envelopeActive === null)
        invalid('La línea no se encuentra en ese movimiento o ya no se puede verificar.');
      return { transaction, line };
    };
    const origins = new Set<number>();
    return annotations.map((entry) => {
      if (origins.has(entry.origin.lineId))
        invalid('Usa una sola reserva por línea de ingreso en este mes.');
      origins.add(entry.origin.lineId);
      const origin = read(entry.origin);
      if (
        origin.transaction.type !== 'INCOME' ||
        origin.line.accountCurrency !== 'USD' ||
        origin.line.amount <= 0
      )
        invalid('El origen debe ser un crédito de ingreso en USD.');
      const incomeMonth = origin.transaction.date.slice(0, 7);
      if (
        strict &&
        (!plan.document.incomeMonth ||
          incomeMonth !== plan.document.incomeMonth ||
          incomeMonth > plan.document.month)
      )
        invalid('El crédito debe pertenecer al mes de cobro guardado en el presupuesto.');
      const allocation = decimal(entry.amount);
      const free = decimal(origin.line.amount)
        .minus(originAmounts.get(entry.origin.lineId) ?? 0)
        .minus(allocation);
      if (free.lt(0)) invalid('La reserva supera el crédito disponible para repartir entre meses.');
      const balances = new Map<number, Balance>();
      balances.set(origin.line.accountId, {
        amount: allocation,
        accountName: origin.line.accountName,
      });
      let previousDate = origin.transaction.date;
      let converted = decimal(0);
      for (const event of entry.events) {
        if (
          usedEvents.has(event.debit.lineId) ||
          usedEvents.has(event.credit.lineId) ||
          event.debit.lineId === event.credit.lineId
        )
          invalid(
            'Ese tramo ya está vinculado. Usa cada movimiento de traslado o conversión una sola vez.',
          );
        const debit = read(event.debit);
        const credit = read(event.credit);
        const amount = decimal(event.amount);
        const source = balances.get(debit.line.accountId);
        if (
          debit.line.accountCurrency !== 'USD' ||
          debit.line.amount >= 0 ||
          credit.line.amount <= 0 ||
          debit.line.accountId === credit.line.accountId ||
          !source ||
          source.amount.lt(amount) ||
          decimal(debit.line.amount).abs().lt(amount) ||
          debit.transaction.date < previousDate ||
          credit.transaction.date < debit.transaction.date
        )
          invalid(
            'Revisa la fecha, la cuenta de origen y el importe que queda reservado en esa cuenta.',
          );
        if (event.kind === 'transfer') {
          if (
            debit.transaction.id !== credit.transaction.id ||
            debit.transaction.type !== 'TRANSFER' ||
            debit.transaction.lines.length !== 2 ||
            credit.line.accountCurrency !== 'USD' ||
            !decimal(debit.line.amount).abs().eq(credit.line.amount)
          )
            invalid(
              'El traslado necesita una salida y una entrada del mismo movimiento USD a USD.',
            );
          const target = balances.get(credit.line.accountId);
          balances.set(credit.line.accountId, {
            amount: (target?.amount ?? decimal(0)).plus(amount),
            accountName: credit.line.accountName,
          });
        } else {
          if (
            debit.transaction.type !== 'EXPENSE' ||
            credit.transaction.type !== 'INCOME' ||
            debit.transaction.id === credit.transaction.id ||
            credit.line.accountCurrency !== 'CRC' ||
            debit.transaction.lines.length !== 1 ||
            credit.transaction.lines.length !== 1
          )
            invalid('La conversión necesita un gasto USD y un ingreso CRC registrados.');
          converted = converted.plus(amount);
        }
        source.amount = source.amount.minus(amount);
        previousDate = credit.transaction.date;
        usedEvents.add(event.debit.lineId);
        usedEvents.add(event.credit.lineId);
      }
      const locationVerified =
        !entry.locationUnverified && incomeMonth === plan.document.incomeMonth;
      return {
        lineId: entry.origin.lineId,
        date: origin.transaction.date,
        description: origin.transaction.description,
        originAccount: origin.line.accountName,
        credit: decimal(origin.line.amount).toFixed(),
        free: free.toFixed(),
        converted: converted.toFixed(),
        remaining: allocation.minus(converted).toFixed(),
        locations: locationVerified
          ? [...balances]
              .filter(([, b]) => b.amount.gt(0))
              .map(([accountId, b]) => ({
                accountId,
                accountName: b.accountName,
                amount: b.amount.toFixed(),
              }))
          : null,
      };
    });
  }

  private view(
    plan: Plan,
    revision: number,
    annotations: IncomeReserveAnnotations,
    traces: ReturnType<BudgetIncomeReserveService['project']> | null,
  ) {
    return {
      planId: plan.id,
      planRevision: plan.revision,
      revision,
      month: plan.document.month,
      incomeMonth: plan.document.incomeMonth,
      annotations,
      traces,
    };
  }

  get(id: string, userId: number) {
    return db.transaction(() => {
      const { plan, row, annotations } = this.current(id, userId);
      let traces;
      try {
        traces = this.project(plan, annotations, false);
      } catch (cause) {
        if (
          !cause ||
          typeof cause !== 'object' ||
          !('code' in cause) ||
          cause.code !== 'VALIDATION_ERROR'
        )
          throw cause;
        traces = null;
      }
      return this.view(plan, row?.revision ?? 0, annotations, traces);
    })();
  }

  save(
    id: string,
    userId: number,
    planRevision: number,
    revision: number,
    annotations: IncomeReserveAnnotations,
  ) {
    return db
      .transaction(() => {
        const { plan, row } = this.current(id, userId);
        if (plan.revision !== planRevision) conflict();
        const currentRevision = row?.revision ?? 0;
        const value = JSON.stringify(annotations);
        if (
          currentRevision !== revision &&
          !(row?.annotations_json === value && currentRevision === revision + 1)
        )
          conflict();
        const traces = this.project(plan, annotations, true);
        if (row?.annotations_json === value)
          return this.view(plan, currentRevision, annotations, traces);
        db.prepare(
          `INSERT INTO budget_income_reserve(plan_id,revision,annotations_json) VALUES(?,1,?)
        ON CONFLICT(plan_id) DO UPDATE SET revision=revision+1,annotations_json=excluded.annotations_json`,
        ).run(id, value);
        return this.view(plan, currentRevision + 1, annotations, traces);
      })
      .immediate();
  }
}
