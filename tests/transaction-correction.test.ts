import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo, Server } from 'node:net';
import type { Database } from 'better-sqlite3';
import { createSyntheticDb } from './helpers/synthetic-db';
import { installCorrections } from '../src/db/transaction-correction';
import { installProjectMovements } from '../src/db/project';
import { installTransferIdempotency } from '../src/db/transfer-idempotency';
import { installBudgetPlans } from '../src/db/budget-plan';
import { installBudgetIncomeReserve } from '../src/db/budget-income-reserve';
import { installImportedTransferLinks } from '../src/db/imported-transfer-link';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'za168-'));
process.env.DB_PATH = path.join(directory, 'ledger.db');
createSyntheticDb(process.env.DB_PATH);
let db: Database, server: Server, url: string;
delete process.env.ZANDAKA_CORRECTION_USER_ID;
delete process.env.ZANDAKA_CORRECTION_ACTOR;
delete process.env.ZANDAKA_CORRECTION_TOKEN_SHA256;
delete process.env.ZANDAKA_CORRECTIONS_ENABLED;
before(async () => {
  db = (await import('../src/db/db')).db;
  const { createApp } = await import('../src/app');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/transactions/';
  db.exec(`
 INSERT INTO user(id,name,base_currency) VALUES(1,'Test','CRC'),(2,'Other','USD');
 INSERT INTO institution(id,user_id,name,type) VALUES(1,1,'Bank','BANK');
 INSERT INTO account(id,user_id,institution_id,name,currency) VALUES(1,1,1,'A','CRC'),(2,1,1,'B','CRC');
 INSERT INTO category(id,user_id,name) VALUES(1,1,'X'),(2,1,'Y');
 INSERT INTO account_envelope(id,account_id,category_id) VALUES(1,1,1),(2,2,2);
 INSERT INTO transactions(id,user_id,date,description,type) VALUES(1,1,'2026-06-01','A','INCOME'),(2,1,'2026-06-02','B','EXPENSE'),(3,2,'2026-06-02','C','EXPENSE');
 INSERT INTO transaction_line(id,transaction_id,account_id,envelope_id,amount) VALUES(1,1,1,1,100),(2,2,1,1,-30);
 INSERT INTO report_snapshot(id,user_id,report_month,base_currency,total_crc,total_usd) VALUES(1,1,'2026-06','CRC',70,0);
 `);
  installTransferIdempotency(db);
  installProjectMovements(db);
  installBudgetPlans(db);
  installBudgetIncomeReserve(db);
  installImportedTransferLinks(db);
  assert.equal((await call(1)).status, 503);
  installCorrections(db);
});
after(() => {
  server?.close();
  db?.close();
  fs.rmSync(directory, { recursive: true, force: true });
});
const change = () => ({
  description: 'Corrección',
  reason: 'Comprobante',
  amount: '42.75',
  requestId: randomUUID(),
  revision: 0,
});
async function call(id: number, path = '', body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(url + id + '/corrections' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json()) as any };
}
async function revisionFor(id: number) {
  const response = await fetch(url + id + '?userId=1');
  const detail = (await response.json()) as {
    correction: { available: boolean; revision: number };
  };
  assert.equal(detail.correction.available, true);
  return detail.correction.revision;
}
test('direct HTTP access, ledger isolation and strict body', async () => {
  installCorrections(db);
  assert.equal((await call(1)).status, 200);
  assert.equal(
    (await call(1, '/preview', change(), { 'Sec-Fetch-Site': 'cross-site' })).status,
    403,
  );
  assert.equal(
    (await call(1, '/preview', change(), { 'Content-Type': 'application/x-www-form-urlencoded' }))
      .status,
    415,
  );
  assert.equal((await call(1, '/preview', { ...change(), reason: '  ' })).status, 400);
  assert.equal((await call(1, '/preview', { ...change(), userId: 2 })).status, 400);
  for (const key of ['ZANDAKA_CORRECTIONS_ENABLED', 'ZANDAKA_CORRECTION_USER_ID']) {
    process.env[key] = key === 'ZANDAKA_CORRECTIONS_ENABLED' ? 'false' : '2';
    try {
      assert.equal((await call(1)).status, 503);
    } finally {
      delete process.env[key];
    }
  }
  assert.equal((await call(3)).status, 404);
  assert.equal((await call(1, '/preview', { ...change(), actor: 'spoof' })).status, 400);
  assert.equal((await call(1, '/preview', { ...change(), amount: '0.123' })).status, 400);
  assert.equal((await call(1, '/confirm', change())).status, 400);
});
test('income and expense: stale review, lost response, audit and frozen snapshot', async () => {
  const snapshot = db.prepare('SELECT * FROM report_snapshot').get();
  for (const id of [1, 2]) {
    const input = change(),
      preview = await call(id, '/preview', input);
    assert.equal(preview.status, 200);
    assert.deepEqual((await call(id)).data, []);
    const body = { ...input, confirmation: preview.data.confirmation };
    assert.equal((await call(id, '/confirm', { ...body, amount: '70' })).status, 409);
    const saved = await call(id, '/confirm', body);
    assert.equal(saved.status, 200);
    assert.deepEqual(await call(id, '/confirm', body), saved);
    assert.equal((await call(id, '/confirm', { ...body, reason: 'other' })).status, 409);
    assert.equal((await call(id, '/preview', change())).data.code, 'STALE');
    assert.equal(saved.data.effects[0].after, id === 1 ? 42.75 : -42.75);
    assert.equal(saved.data.actor, 'Acceso local');
    assert.ok(Date.parse(saved.data.appliedAt));
    assert.deepEqual((await call(id)).data, [saved.data]);
  }
  assert.deepEqual(db.prepare('SELECT * FROM report_snapshot').get(), snapshot);
  assert.throws(() => db.exec('DELETE FROM transaction_correction'));
});
test('project, reserve and active link block writes even after preview', async () => {
  const input = { ...change(), revision: await revisionFor(1), amount: '2' };
  const preview = await call(1, '/preview', input);
  assert.equal(preview.status, 200);
  db.exec(
    "INSERT INTO project(id,user_id,title,created_at,updated_at) VALUES('p',1,'P','now','now'); INSERT INTO project_transaction_line VALUES('p',1,'refund')",
  );
  assert.equal(
    (await call(1, '/confirm', { ...input, confirmation: preview.data.confirmation })).data.code,
    'REFERENCED',
  );
  db.exec(
    "DELETE FROM project_transaction_line;INSERT INTO budget_plan(id,user_id,month,document_json,revision,status) VALUES('p',1,'2026-06','{}',1,'draft');INSERT INTO budget_income_reserve VALUES('p',1,'[{\"origin\":{\"transactionId\":1}}]')",
  );
  assert.equal((await call(1, '/preview', input)).data.code, 'REFERENCED');
  db.exec(
    "DELETE FROM budget_income_reserve;INSERT INTO imported_transfer_link(user_id,outflow_id,inflow_id,linked_at) VALUES(1,2,1,'now')",
  );
  assert.equal((await call(1, '/preview', input)).data.code, 'REFERENCED');
});
test('transfer rolls back on second leg failure, preserves original replay, checks both reconciliations', async () => {
  const { TransferService } = await import('../src/services/transfer.service');
  const service = new TransferService();
  const request = {
    userId: 1,
    requestId: randomUUID(),
    amount: 10,
    description: 'Transfer',
    date: '2026-06-03',
    from: { accountId: 1, envelopeId: 1 },
    to: { accountId: 2, envelopeId: 2 },
  };
  const original = service.create(request);
  const id = original.transaction.id,
    input = change(),
    preview = await call(id, '/preview', input);
  assert.equal(preview.status, 200);
  const body = { ...input, confirmation: preview.data.confirmation };
  db.exec(
    "CREATE TRIGGER fail_leg BEFORE UPDATE ON transaction_line WHEN OLD.account_id=2 BEGIN SELECT RAISE(ABORT,'failure'); END",
  );
  assert.equal((await call(id, '/confirm', body)).status, 500);
  assert.deepEqual((await call(id)).data, []);
  assert.deepEqual(service.create(request), original);
  db.exec('DROP TRIGGER fail_leg');
  const saved = await call(id, '/confirm', body);
  assert.equal(saved.status, 200);
  assert.deepEqual(
    db
      .prepare('SELECT amount FROM transaction_line WHERE transaction_id=? ORDER BY id')
      .pluck()
      .all(id),
    [-42.75, 42.75],
  );
  assert.deepEqual(service.create(request), original);
  const next = { ...change(), amount: '55', revision: await revisionFor(id) };
  const beforeReconciliation = await call(id, '/preview', next);
  assert.equal(beforeReconciliation.status, 200);
  db.exec(
    "INSERT INTO reconciliation(account_id,date,real_balance,status,is_active) VALUES(2,'2026-06-03',0,'BALANCED',0)",
  );
  assert.equal(
    (await call(id, '/confirm', { ...next, confirmation: beforeReconciliation.data.confirmation }))
      .data.code,
    'RECONCILED',
  );
  assert.equal((await call(id, '/preview', next)).data.code, 'RECONCILED');
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  assert.equal((await call(id)).data.length, 1);
});
