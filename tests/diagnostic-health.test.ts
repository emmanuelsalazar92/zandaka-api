import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { createSyntheticDb } from './helpers/synthetic-db';

test('diagnostics are gated, read-only and bounded with independent evidence', async (t) => {
  const file = path.join(os.tmpdir(), `diagnostics-${randomUUID()}.db`);
  const accessFile = path.join(os.tmpdir(), `diagnostics-${randomUUID()}.json`);
  const operator = randomBytes(32).toString('base64url');
  const viewer = randomBytes(32).toString('base64url');
  const headers = { Authorization: `Bearer ${operator}` };
  fs.writeFileSync(
    accessFile,
    JSON.stringify(
      [
        { token: operator, role: 'operator' },
        { token: viewer, role: 'viewer' },
      ].map(({ token, role }) => ({
        tokenSha256: createHash('sha256').update(token).digest('hex'),
        role,
      })),
    ),
    { mode: 0o600, flag: 'wx' },
  );
  createSyntheticDb(file);
  process.env.DB_PATH = file;
  const { default: db } = await import('../src/db/db');
  const { createApp } = await import('../src/app');
  const nativeFetch = globalThis.fetch;
  const servers: ReturnType<ReturnType<typeof createApp>['listen']>[] = [];
  t.after(async () => {
    for (const server of servers)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(file);
    fs.rmSync(accessFile);
    delete process.env.ZANDAKA_OPERATOR_DIAGNOSTICS_ENABLED;
    delete process.env.ZANDAKA_DIAGNOSTICS_ACCESS_FILE;
    delete process.env.ZANDAKA_DIAGNOSTICS_ACCESS_JSON;
    delete process.env.ZANDAKA_DIAGNOSTICS_TRUSTED_NETWORK;
  });
  const serve = async () => {
    const server = createApp().listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  delete process.env.ZANDAKA_OPERATOR_DIAGNOSTICS_ENABLED;
  delete process.env.ZANDAKA_DIAGNOSTICS_ACCESS_FILE;
  delete process.env.ZANDAKA_DIAGNOSTICS_ACCESS_JSON;
  process.env.ZANDAKA_DIAGNOSTICS_TRUSTED_NETWORK = 'true';
  const publicOrigin = await serve();
  for (const endpoint of ['/health', '/api/health']) {
    const res = await nativeFetch(publicOrigin + endpoint);
    assert.equal(res.status, 200);
    const result = (await res.json()) as { status: string; timestamp: string };
    assert.deepEqual(Object.keys(result).sort(), ['status', 'timestamp']);
    assert.equal(result.status, 'ok');
  }
  assert.equal((await nativeFetch(publicOrigin + '/api/diagnostics/health')).status, 404);

  process.env.ZANDAKA_OPERATOR_DIAGNOSTICS_ENABLED = 'true';
  const unconfigured = await serve();
  assert.equal(
    (await nativeFetch(unconfigured + '/api/diagnostics/health', { headers })).status,
    503,
  );
  assert.equal((await nativeFetch(unconfigured + '/api/health')).status, 200);
  process.env.ZANDAKA_DIAGNOSTICS_ACCESS_FILE = accessFile;
  const fileOrigin = await serve();
  assert.equal((await nativeFetch(fileOrigin + '/api/diagnostics/health')).status, 401);
  process.env.ZANDAKA_DIAGNOSTICS_ACCESS_JSON = fs.readFileSync(accessFile, 'utf8');
  const ambiguous = await serve();
  assert.equal((await nativeFetch(ambiguous + '/api/diagnostics/health', { headers })).status, 503);
  delete process.env.ZANDAKA_DIAGNOSTICS_ACCESS_FILE;
  for (const invalid of [
    '{',
    ' '.repeat(16385),
    JSON.stringify([{ role: 'operator', token: operator }]),
  ]) {
    process.env.ZANDAKA_DIAGNOSTICS_ACCESS_JSON = invalid;
    const origin = await serve();
    assert.equal((await nativeFetch(origin + '/api/diagnostics/health', { headers })).status, 503);
    assert.equal((await nativeFetch(origin + '/api/health')).status, 200);
  }
  process.env.ZANDAKA_DIAGNOSTICS_ACCESS_JSON = fs.readFileSync(accessFile, 'utf8');
  const enabled = await serve();
  const diagnostics = enabled + '/api/diagnostics/health';
  for (const [requestHeaders, expected] of [
    [{ 'X-Operator': 'true' }, 401],
    [{ Authorization: `Bearer ${randomBytes(32).toString('base64url')}` }, 401],
    [{ Authorization: `Bearer ${viewer}` }, 403],
  ] as const) {
    const response = await nativeFetch(diagnostics, { headers: requestHeaders });
    assert.equal(response.status, expected);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      error: {
        code: expected === 401 ? 'OPERATOR_AUTHENTICATION_REQUIRED' : 'OPERATOR_ACCESS_REQUIRED',
      },
    });
  }
  assert.equal((await nativeFetch(enabled + '/api/health')).status, 200);
  // In Costa Rica this UTC instant is still November 9.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-10T03:00:00Z') });
  let elapsed = 0;
  const now = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => elapsed);
  let providerCalls = 0;
  let providerPath = '';
  let aborts = 0;
  let mode: 'current' | 'stale' | 'missing' | 'invalid' | 'future' | 'timeout' = 'missing';
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    providerCalls++;
    providerPath = new URL(input).pathname;
    if (mode === 'timeout') {
      const signal = init.signal!;
      return new Promise<Response>((_resolve, reject) =>
        signal.addEventListener(
          'abort',
          () => {
            aborts++;
            reject(signal.reason);
          },
          { once: true },
        ),
      );
    }
    if (mode === 'missing') return new Response(null, { status: 404 });
    const fecha = {
      current: '08/11/2026',
      stale: '2026-11-07',
      invalid: '31/02/2026',
      future: '2026-11-10',
    }[mode];
    return Response.json({ compra: 500, venta: 510, fecha });
  });
  const read = async () => {
    const res = await nativeFetch(diagnostics, { headers });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const report = (await res.json()) as {
      checkedAt: string;
      checks: Array<{
        id: string;
        scope: string;
        state: string;
        reasonCode: string;
        checkedAt: string;
        dataDate?: string;
      }>;
    };
    assert.ok(Number.isFinite(Date.parse(report.checkedAt)));
    assert.deepEqual(
      report.checks.map((item) => item.id),
      ['api', 'sqlite', 'exchangeRate', 'reportArchive'],
    );
    for (const item of report.checks) {
      const keys = [
        'checkedAt',
        'id',
        'reasonCode',
        'scope',
        'state',
        ...(item.dataDate ? ['dataDate'] : []),
      ];
      assert.deepEqual(Object.keys(item).sort(), keys.sort());
      assert.ok(Number.isFinite(Date.parse(item.checkedAt)));
    }
    return Object.fromEntries(report.checks.map((item) => [item.id, item]));
  };
  const refresh = () => {
    elapsed += 60_001;
  };

  // Check a cold timeout before any observation exists and prove actual cancellation.
  mode = 'timeout';
  const coldStarted = now();
  assert.equal((await read()).exchangeRate.reasonCode, 'FX_TIMEOUT_NO_OBSERVATION');
  assert.equal(aborts, 1);
  assert.ok(now() - coldStarted < 3900);
  refresh();
  mode = 'missing';
  assert.equal((await read()).exchangeRate.state, 'unknown');
  refresh();
  mode = 'current';
  const callsBefore = providerCalls;
  const [first, second] = await Promise.all([read(), read()]);
  assert.equal(providerCalls, callsBefore + 1);
  assert.equal(providerPath, '/api/09/11/2026');
  assert.equal(first.api.state, 'ok');
  assert.equal(first.sqlite.state, 'ok');
  assert.equal(first.reportArchive.reasonCode, 'ARCHIVE_EMPTY');
  assert.equal(first.exchangeRate.state, 'ok');
  assert.equal(first.exchangeRate.dataDate, '2026-11-08');
  assert.deepEqual(first.exchangeRate, second.exchangeRate);
  for (const host of [publicOrigin, new URL(diagnostics).origin]) {
    const res = await nativeFetch(host + '/api/health/summary');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const summary = (await res.json()) as {
      checkedAt: string;
      checks: Array<{ id: string; checkedAt: string }>;
    };
    assert.deepEqual(Object.keys(summary).sort(), ['checkedAt', 'checks']);
    assert.ok(Number.isFinite(Date.parse(summary.checkedAt)));
    assert.deepEqual(
      summary.checks.map((item: { id: string }) => item.id),
      Object.keys(first),
    );
    for (const item of summary.checks) {
      assert.ok(Number.isFinite(Date.parse(item.checkedAt)));
      assert.deepEqual(item, {
        id: item.id,
        state: first[item.id].state,
        checkedAt: item.checkedAt,
        ...(item.id === 'exchangeRate' ? { dataDate: '2026-11-08' } : {}),
      });
    }
  }
  await read();
  assert.equal(providerCalls, callsBefore + 1);
  for (const [nextMode, state, reason] of [
    ['stale', 'degraded', 'FX_STALE'],
    ['invalid', 'unknown', 'FX_DATE_UNVERIFIED'],
    ['future', 'unknown', 'FX_DATE_UNVERIFIED'],
    ['timeout', 'degraded', 'FX_TIMEOUT'],
  ] as const) {
    mode = nextMode;
    refresh();
    const { exchangeRate } = await read();
    assert.equal(exchangeRate.state, state);
    assert.equal(exchangeRate.reasonCode, reason);
    assert.equal(exchangeRate.dataDate, state === 'degraded' ? '2026-11-07' : undefined);
  }
  assert.equal(aborts, 2);

  const user = db.prepare("INSERT INTO user(name,base_currency) VALUES('Fixture','CRC')").run();
  const snapshot = db
    .prepare(
      "INSERT INTO report_snapshot(user_id,report_month,base_currency,total_crc) VALUES(?,'2026-11','CRC',12)",
    )
    .run(user.lastInsertRowid);
  const changes = () => db.prepare('SELECT total_changes()').pluck().get();
  const before = changes();
  const warmStarted = now();
  for (let i = 0; i < 10; i++)
    assert.equal((await read()).reportArchive.reasonCode, 'ARCHIVE_SAMPLE_OK');
  t.diagnostic(`10 warm HTTP reads took ${(now() - warmStarted).toFixed(1)} ms`);
  assert.equal(changes(), before);
  db.prepare('UPDATE report_snapshot SET total_crc=? WHERE id=?').run(
    100_000_000_000_000,
    snapshot.lastInsertRowid,
  );
  assert.equal((await read()).reportArchive.reasonCode, 'ARCHIVE_INVALID');
  db.prepare("UPDATE report_snapshot SET total_crc='invalid' WHERE id=?").run(
    snapshot.lastInsertRowid,
  );
  assert.equal((await read()).reportArchive.reasonCode, 'ARCHIVE_INVALID');
  db.exec('ALTER TABLE report_snapshot RENAME TO hidden_archive');
  const partial = await read();
  assert.equal(partial.sqlite.state, 'ok');
  assert.equal(partial.reportArchive.reasonCode, 'ARCHIVE_UNAVAILABLE');
  db.exec('ALTER TABLE hidden_archive RENAME TO report_snapshot');

  const lock = new Database(file);
  const busyTimeout = db.pragma('busy_timeout', { simple: true });
  try {
    lock.exec('BEGIN EXCLUSIVE');
    const busyStarted = now();
    const unavailable = await read();
    const busyMs = now() - busyStarted;
    t.diagnostic(`HTTP read under exclusive SQLite lock took ${busyMs.toFixed(1)} ms`);
    assert.ok(busyMs < 750);
    assert.equal(unavailable.api.state, 'ok');
    assert.equal(unavailable.sqlite.reasonCode, 'SQLITE_UNAVAILABLE');
    assert.equal(unavailable.reportArchive.state, 'unknown');
    assert.equal(unavailable.reportArchive.reasonCode, 'SQLITE_REQUIRED');
    assert.equal(unavailable.exchangeRate.reasonCode, 'FX_TIMEOUT');
    assert.equal(db.pragma('busy_timeout', { simple: true }), busyTimeout);
  } finally {
    lock.close();
  }
  assert.equal((await read()).sqlite.state, 'ok');
});
