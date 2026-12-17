import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import db from '../db/db';
import { ReportRepository } from '../repositories/report.repo';
import { decimal, MoneyError } from '../utils/money';
import { ExchangeRateService } from './exchange-rate.service';

const fxTimeoutMs = 2000;
const fxCacheMs = 60_000;
const dayMs = 86_400_000;
const dateSchema = z.iso.date();
const costaRicaDate = new Intl.DateTimeFormat('en', {
  timeZone: 'America/Costa_Rica',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

type Reasons = {
  ok: 'API_REACHED' | 'SQLITE_READ_OK' | 'FX_CURRENT' | 'ARCHIVE_SAMPLE_OK' | 'ARCHIVE_EMPTY';
  degraded: 'FX_STALE' | 'FX_TIMEOUT' | 'FX_SOURCE_UNAVAILABLE';
  failed: 'SQLITE_UNAVAILABLE' | 'ARCHIVE_UNAVAILABLE' | 'ARCHIVE_INVALID';
  unknown:
    | 'SQLITE_REQUIRED'
    | 'FX_DATE_UNVERIFIED'
    | 'FX_UNAVAILABLE'
    | 'FX_TIMEOUT_NO_OBSERVATION';
};
type State = keyof Reasons;
type Evidence = {
  [S in State]: { state: S; reasonCode: Reasons[S]; dataDate?: string };
}[State];

const historicalAmount = z
  .number()
  .refine((value) => decimal(value).abs().times(100).lte(Number.MAX_SAFE_INTEGER));
const archiveHeader = z.object({
  report_month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  base_currency: z.enum(['CRC', 'USD']),
  total_crc: historicalAmount,
  total_usd: historicalAmount,
  exchange_rate_used: z.number().nullable(),
  consolidated_amount: historicalAmount.nullable(),
  generated_at: z.string().min(1),
  version: z.number().int().positive(),
  is_latest: z.union([z.literal(0), z.literal(1)]),
  status: z.enum(['DRAFT', 'FINALIZED', 'ARCHIVED']),
});

const check = (id: string, scope: string, evidence: Evidence) => ({
  id,
  scope,
  ...evidence,
  checkedAt: new Date().toISOString(),
});

function accountingDay(now: Date) {
  const parts = costaRicaDate.formatToParts(now);
  return ['year', 'month', 'day']
    .map((type) => parts.find((part) => part.type === type)?.value)
    .join('-');
}

function referenceDate(raw: string) {
  const dayFirst = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw.trim());
  return dateSchema.safeParse(
    dayFirst ? `${dayFirst[3]}-${dayFirst[2]}-${dayFirst[1]}` : raw.trim(),
  );
}

const rates = new ExchangeRateService();
let lastDataDate: string | undefined;
let cache: { day: string; expiresAt: number; result: ReturnType<typeof check> } | undefined;
let inFlight: { day: string; result: Promise<ReturnType<typeof check>> } | undefined;

async function checkRate(today: string): Promise<Evidence> {
  const [year, month, day] = today.split('-').map(Number);
  const signal = AbortSignal.timeout(fxTimeoutMs);
  try {
    const rate = await rates.getByDate(day, month, year, signal);
    const date = referenceDate(rate.fecha);
    if (
      !date.success ||
      date.data > today ||
      !Number.isFinite(rate.compra) ||
      !Number.isFinite(rate.venta) ||
      rate.compra <= 0 ||
      rate.venta <= 0
    ) {
      return { state: 'unknown', reasonCode: 'FX_DATE_UNVERIFIED' };
    }
    lastDataDate = date.data;
    const age = (Date.parse(today) - Date.parse(date.data)) / dayMs;
    return age <= 1
      ? { state: 'ok', reasonCode: 'FX_CURRENT', dataDate: date.data }
      : { state: 'degraded', reasonCode: 'FX_STALE', dataDate: date.data };
  } catch {
    if (lastDataDate && lastDataDate <= today) {
      return {
        state: 'degraded',
        reasonCode: signal.aborted ? 'FX_TIMEOUT' : 'FX_SOURCE_UNAVAILABLE',
        dataDate: lastDataDate,
      };
    }
    return {
      state: 'unknown',
      reasonCode: signal.aborted ? 'FX_TIMEOUT_NO_OBSERVATION' : 'FX_UNAVAILABLE',
    };
  }
}

function exchangeEvidence(day: string) {
  if (cache?.day === day && performance.now() < cache.expiresAt)
    return Promise.resolve(cache.result);
  if (inFlight?.day === day) return inFlight.result;
  const result = checkRate(day).then((evidence) => {
    const observation = check('exchangeRate', 'dashboard-reference-accounting-date', evidence);
    if (inFlight?.result === result) {
      cache = { day, expiresAt: performance.now() + fxCacheMs, result: observation };
      inFlight = undefined;
    }
    return observation;
  });
  inFlight = { day, result };
  return result;
}

const reports = new ReportRepository();
function sqliteEvidence() {
  let sqlite: Evidence = { state: 'failed', reasonCode: 'SQLITE_UNAVAILABLE' };
  let archive: Evidence = { state: 'unknown', reasonCode: 'SQLITE_REQUIRED' };
  try {
    // Temporarily disable lock waits for these synchronous probes only. No request
    // can interleave on this connection until its original timeout is restored.
    const originalTimeout = db.pragma('busy_timeout', { simple: true }) as number;
    db.pragma('busy_timeout = 0');
    try {
      db.prepare('SELECT id FROM transactions ORDER BY id LIMIT 1').get();
      sqlite = { state: 'ok', reasonCode: 'SQLITE_READ_OK' };
      try {
        const sample = reports.sampleArchiveHeader();
        archive =
          sample === undefined
            ? { state: 'ok', reasonCode: 'ARCHIVE_EMPTY' }
            : archiveHeader.safeParse(sample).success
              ? { state: 'ok', reasonCode: 'ARCHIVE_SAMPLE_OK' }
              : { state: 'failed', reasonCode: 'ARCHIVE_INVALID' };
      } catch (error) {
        archive = {
          state: 'failed',
          reasonCode: error instanceof MoneyError ? 'ARCHIVE_INVALID' : 'ARCHIVE_UNAVAILABLE',
        };
      }
    } finally {
      db.pragma(`busy_timeout = ${originalTimeout}`);
    }
  } catch {
    // A failed core read leaves dependent checks without evidence.
    sqlite = { state: 'failed', reasonCode: 'SQLITE_UNAVAILABLE' };
    archive = { state: 'unknown', reasonCode: 'SQLITE_REQUIRED' };
  }
  return [
    check('sqlite', 'ledger-single-row-read', sqlite),
    check('reportArchive', 'archive-single-header-sample', archive),
  ];
}

export async function diagnosticHealth() {
  const api = check('api', 'process-response', { state: 'ok', reasonCode: 'API_REACHED' });
  const exchange = exchangeEvidence(accountingDay(new Date()));
  const [sqlite, archive] = sqliteEvidence();
  const exchangeRate = await exchange;
  return { checkedAt: new Date().toISOString(), checks: [api, sqlite, exchangeRate, archive] };
}
