import { installReportTrace } from '../src/db/report-trace';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Database } from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo, Server } from 'node:net';
import {
  importedTransferLinksReady,
  installImportedTransferLinks,
} from '../src/db/imported-transfer-link';
import { createSyntheticDb } from './helpers/synthetic-db';
import { importedTransferCounterpart } from '../src/db/transaction-classification';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zandaka-imported-links-'));
const dbPath = path.join(directory, 'ledger.db');
process.env.DB_PATH = dbPath;
createSyntheticDb(dbPath);
let db: Database, server: Server, baseUrl: string;

before(async () => {
  db = (await import('../src/db/db')).db;
  installReportTrace(db);
  const { createApp } = await import('../src/app');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/transactions`;
  db.exec(`
    INSERT INTO user(id,name,base_currency) VALUES (1,'Synthetic','CRC'),(2,'Other','CRC');
    INSERT INTO institution(id,user_id,name,type) VALUES (1,1,'Synthetic bank','BANK'),(2,2,'Other bank','BANK');
    INSERT INTO account(id,user_id,institution_id,name,currency) VALUES
      (1,1,1,'Source','CRC'),(2,1,1,'Destination','CRC'),(3,1,1,'Dollar account','USD'),(4,2,2,'Private','CRC');
    INSERT INTO category(id,user_id,name) VALUES (1,1,'Synthetic category'),(2,2,'Private category');
    INSERT INTO account_envelope(id,account_id,category_id) VALUES (1,1,1),(2,2,1),(3,3,1),(4,4,2);
    INSERT INTO transactions(id,user_id,date,description,type) VALUES
      (1,1,'2026-11-18','Bank A ref A500','EXPENSE'),
      (2,1,'2026-11-19','Bank B ref B500','INCOME'),
      (3,1,'2026-11-20','Second matching destination','INCOME'),
      (4,1,'2026-11-20','Different cents','INCOME'),
      (5,1,'2026-11-20','Same account','INCOME'),
      (6,1,'2026-11-20','Different currency','INCOME'),
      (7,2,'2026-11-20','Private movement','INCOME'),
      (8,1,'2026-11-20','Native transfer','TRANSFER'),
      (9,1,'2026-11-20','Adjustment','ADJUSTMENT'),
      (10,1,'2026-11-20','Split expense','EXPENSE'),
      (11,1,'2026-11-20','Malformed sign','EXPENSE'),
      (12,1,'2026-11-20','Fractional cent','INCOME'),
      (13,1,'2026-11-20','Foreign account reference','INCOME'),
      (14,1,'2026-11-20','Another valid source','EXPENSE');
    INSERT INTO transaction_line(transaction_id,account_id,envelope_id,amount) VALUES
      (1,1,1,-500),(2,2,2,500),(3,2,2,500),
      (4,2,2,500.01),(5,1,1,500),(6,3,3,500),(7,4,4,500),
      (8,1,1,-500),(8,2,2,500),(9,1,1,-500),(10,1,1,-200),
      (10,1,1,-300),(11,1,1,500),(12,2,2,500.001),
      (13,4,4,500),(14,1,1,-500);
  `);
});

beforeEach(() => {
  // Reset only the auxiliary table, including self-referencing historical revisions.
  db.pragma('foreign_keys = OFF');
  db.exec('DROP TABLE IF EXISTS imported_transfer_link');
  db.pragma('foreign_keys = ON');
});

async function request(route: string, data?: object) {
  const response = await fetch(
    baseUrl + route,
    data && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    },
  );
  return {
    status: response.status,
    cache: response.headers.get('cache-control'),
    body: (await response.json()) as any,
  };
}

async function getApi(route: string, body?: object) {
  const response = await fetch(
    baseUrl.replace('/api/transactions', '/api') + route,
    body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  assert.equal(response.status, body ? 201 : 200);
  if (response.headers.get('content-type')?.includes('text/html')) return response.text();
  return (await response.json()) as any;
}
const confirm = (outflowId = 1, inflowId = 2, previousLinkId?: number) =>
  request('/imported-transfer-links', { userId: 1, outflowId, inflowId, previousLinkId });
const unlink = (id: number, userId = 1) =>
  request(`/imported-transfer-links/${id}/unlink`, { userId });
const detail = (id: number) => request(`/${id}?userId=1`);
const links = () => db.prepare('SELECT * FROM imported_transfer_link ORDER BY id').all();
const ledger = () => ({
  headers: db.prepare('SELECT * FROM transactions ORDER BY id').all(),
  lines: db.prepare('SELECT * FROM transaction_line ORDER BY id').all(),
  totals: db
    .prepare(
      'SELECT account_id, envelope_id, SUM(amount) FROM transaction_line GROUP BY 1,2 ORDER BY 1,2',
    )
    .all(),
});

test('explicit preparation is repeatable, additive and refuses incompatible tables', async () => {
  const original = ledger();
  assert.deepEqual((await detail(1)).body.importedTransferLink, { state: 'unavailable' });
  assert.equal((await confirm()).status, 503);
  db.exec('CREATE TABLE imported_transfer_link(id INTEGER PRIMARY KEY)');
  assert.throws(() => installImportedTransferLinks(db));
  assert.deepEqual(
    db.prepare("SELECT name FROM sqlite_schema WHERE tbl_name = 'imported_transfer_link'").all(),
    [{ name: 'imported_transfer_link' }],
  );
  db.exec('DROP TABLE imported_transfer_link');
  installImportedTransferLinks(db);
  installImportedTransferLinks(db);
  assert.equal(importedTransferLinksReady(db), true);
  assert.deepEqual((await detail(1)).body.importedTransferLink, { state: 'none' });
  const legacy = await confirm();
  assert.equal(legacy.status, 200);
  assert.equal(legacy.body.outflow.sourceAmountText, null);
  assert.deepEqual(ledger(), original);
});

test('confirm, inspect, unlink and explicitly relink without changing either original or any balance', async () => {
  installImportedTransferLinks(db);
  db.exec(`
    ALTER TABLE transaction_line ADD COLUMN source_amount_text TEXT;
    UPDATE transaction_line SET source_amount_text = '-500.00' WHERE transaction_id = 1;
    UPDATE transaction_line SET source_amount_text = '500.00' WHERE transaction_id = 2;
  `);
  const original = ledger();
  const { body: first, status, cache } = await confirm();
  assert.equal(status, 200);
  assert.equal(cache, 'no-store');
  assert.equal(first.state, 'linked');
  assert.equal(first.outflow.description, 'Bank A ref A500');
  assert.equal(first.inflow.description, 'Bank B ref B500');
  assert.equal(first.outflow.date, '2026-11-18');
  assert.equal(first.inflow.date, '2026-11-19');
  assert.equal(first.outflow.amount, -500);
  assert.equal(first.inflow.amount, 500);
  assert.equal(first.outflow.sourceAmountText, '-500.00');
  assert.equal(first.inflow.sourceAmountText, '500.00');
  assert.equal(first.outflow.currency, 'CRC');
  for (const id of [1, 2]) assert.deepEqual((await detail(id)).body.importedTransferLink, first);
  assert.deepEqual((await confirm()).body, first);
  assert.equal((await unlink(first.id, 2)).status, 404);

  const { body: closed } = await unlink(first.id);
  assert.equal(closed.id, first.id);
  assert.equal(closed.linkedAt, first.linkedAt);
  assert.equal(closed.state, 'unlinked');
  assert.ok(Date.parse(closed.unlinkedAt) >= Date.parse(closed.linkedAt));
  assert.deepEqual((await unlink(first.id)).body, closed);
  assert.deepEqual((await confirm()).body, closed);
  assert.deepEqual((await detail(2)).body.importedTransferLink, closed);

  const { body: renewed } = await confirm(1, 2, first.id);
  assert.equal(renewed.state, 'linked');
  assert.notEqual(renewed.id, first.id);
  assert.equal(renewed.previousLinkId, first.id);
  assert.deepEqual((await confirm(1, 2, first.id)).body, renewed);
  assert.deepEqual((await confirm()).body, closed);
  assert.deepEqual((await unlink(first.id)).body, closed);
  assert.deepEqual((await detail(1)).body.importedTransferLink, renewed);
  assert.throws(
    () =>
      db.prepare('UPDATE imported_transfer_link SET unlinked_at = NULL WHERE id = ?').run(first.id)
        .changes,
    /can only be closed/,
  );
  assert.throws(() => db.prepare('DELETE FROM transactions WHERE id = 1').run(), /FOREIGN KEY/);
  installImportedTransferLinks(db);
  assert.equal(links().length, 2);
  assert.deepEqual(ledger(), original);
});

test('rejects ineligible originals and scopes both IDs and audit links to the owner', async () => {
  installImportedTransferLinks(db);
  for (const [from, to] of [
    [1, 4],
    [1, 5],
    [1, 6],
    [8, 2],
    [9, 2],
    [10, 2],
    [11, 2],
    [1, 12],
    [1, 13],
    [2, 1],
    [1, 1],
  ]) {
    assert.equal((await confirm(from, to)).status, 400, `${from} to ${to}`);
  }
  const other = await confirm(1, 7);
  assert.equal(other.status, 404);
  assert.deepEqual(other.body, (await confirm(1, 999)).body);
  assert.equal((await confirm(1, 2, 999)).status, 409);
  assert.equal((await unlink(1)).status, 404);
  assert.equal((await unlink(9007199254740992)).status, 400);
  assert.deepEqual(links(), []);
});

test('accepts exact USD cents across owned accounts', async () => {
  installImportedTransferLinks(db);
  db.exec(`
    INSERT INTO account(id,user_id,institution_id,name,currency) VALUES (5,1,1,'Second dollar account','USD');
    INSERT INTO account_envelope(id,account_id,category_id) VALUES (5,5,1);
    INSERT INTO transactions(id,user_id,date,description,type) VALUES
      (15,1,'2026-11-20','USD debit','EXPENSE'),(16,1,'2026-11-21','USD credit','INCOME');
    INSERT INTO transaction_line(transaction_id,account_id,envelope_id,amount) VALUES
      (15,3,3,-0.02),(16,5,5,0.02);
  `);
  const original = ledger();
  const { status, body } = await confirm(15, 16);
  assert.equal(status, 200);
  assert.deepEqual(
    [body.outflow.currency, body.outflow.amount, body.inflow.currency, body.inflow.amount],
    ['USD', -0.02, 'USD', 0.02],
  );
  assert.deepEqual(ledger(), original);
});

test('competing confirmations allow one link, and an unlinked movement can join a different pair', async () => {
  installImportedTransferLinks(db);
  const { body: first } = await confirm();
  assert.equal((await confirm(14, 2)).status, 409);
  await unlink(first.id);
  const [a, b] = await Promise.all([confirm(1, 2, first.id), confirm(1, 3)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const winner = a.status === 200 ? a.body : b.body;
  assert.equal(links().length, 2);
  assert.equal((await detail(1)).body.importedTransferLink.id, winner.id);

  // The database constraint also covers participation in the opposite role.
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO imported_transfer_link
    (user_id,outflow_id,inflow_id,linked_at) VALUES (1,2,1,'2026-11-20')`,
        )
        .run(),
    /already linked/,
  );
  assert.equal(links().length, 2);
});

test('a failure after insertion rolls back the new link and preserves the ledger', async (context) => {
  installImportedTransferLinks(db);
  const original = ledger();
  const prepare = db.prepare.bind(db);
  let rowsBeforeFailure: unknown[] = [];
  const readBack = context.mock.method(db, 'prepare', (sql: string) => {
    if (sql === 'SELECT * FROM imported_transfer_link WHERE id = ? AND user_id = ?') {
      rowsBeforeFailure = prepare('SELECT id FROM imported_transfer_link').all();
      throw new Error('Synthetic read-back failure');
    }
    return prepare(sql);
  });
  try {
    const failed = await confirm();
    assert.equal(failed.status, 500);
    assert.equal(failed.body.error.code, 'INTERNAL_ERROR');
    assert.equal(rowsBeforeFailure.length, 1);
    assert.deepEqual(links(), []);
    assert.deepEqual(ledger(), original);
  } finally {
    readBack.mock.restore();
  }
  assert.equal((await confirm()).status, 200);
});

test('operating views exclude each leg on its own accounting date, with cutoff balances intact', async () => {
  const { ReconciliationRepository } = await import('../src/repositories/reconciliation.repo');
  const reconciliation = new ReconciliationRepository();
  db.exec(`
    DELETE FROM transaction_line WHERE transaction_id = 12;
    INSERT INTO transactions(id,user_id,date,description,type) VALUES
      (20,1,'2026-01-01','Opening A','INCOME'),(21,1,'2026-01-31','Debit','EXPENSE'),
      (22,1,'2026-02-01','Credit','INCOME'),(23,1,'2026-02-02','Expense','EXPENSE'),
      (24,1,'2026-02-03','Native','TRANSFER');
    INSERT INTO transaction_line(transaction_id,account_id,envelope_id,amount) VALUES
      (20,1,1,1500),(21,1,1,-500),(22,2,2,500),(23,1,1,-30),(24,1,1,-5),(24,2,2,5);
  `);
  installImportedTransferLinks(db);
  const monthly = (month: string, legacy = false) =>
    getApi(`/reports/monthly-expenses?month=${month}${legacy ? '' : '&type=EXPENSE'}`);
  const history = async (month: string, type: string) => {
    const result = await request(
      `?userId=1&type=${type}&from=${month}-01&to=${month}-${month === '2026-02' ? '28' : '31'}`,
    );
    assert.equal(result.status, 200);
    assert.equal(result.body.meta.totalItems, result.body.data.length);
    return result.body.data as {
      id: number;
      type: string;
      amount: number;
      importedTransferCounterpartId?: number;
    }[];
  };
  const balances = () => [
    reconciliation.computeCalculatedBalance(1, '2026-01-31'),
    reconciliation.computeCalculatedBalance(2, '2026-01-31'),
    reconciliation.computeCalculatedBalance(2, '2026-02-01'),
  ];
  const balanceReports = await getApi('/reports/account-balances');
  const reportParameters = { user_id: 1, report_month: '2026-01', usd_to_crc_rate: 500 };
  const savedReport = await getApi('/reports/generate', reportParameters);
  const htmlRoute = `/reports/${savedReport.data.id}/html`;
  const originalHtml = await getApi(htmlRoute);
  const before = ledger();
  assert.deepEqual(balances(), [1000, 0, 500]);
  assert.equal((await monthly('2026-01'))[0].total, -500);
  const confirmed = await confirm(21, 22);
  assert.equal(confirmed.status, 200);
  assert.deepEqual(await monthly('2026-01'), []);
  assert.deepEqual(await monthly('2026-01', true), []);
  assert.equal((await monthly('2026-02'))[0].total, -30);
  assert.equal((await monthly('2026-02', true))[0].total, -35);
  assert.deepEqual(await history('2026-01', 'EXPENSE'), []);
  assert.deepEqual(await history('2026-02', 'INCOME'), []);
  const janTransfers = await history('2026-01', 'TRANSFER');
  assert.deepEqual(
    janTransfers.map(({ id, type, amount, importedTransferCounterpartId }) => [
      id,
      type,
      amount,
      importedTransferCounterpartId,
    ]),
    [[21, 'EXPENSE', -500, 22]],
  );
  assert.deepEqual(
    (await history('2026-02', 'TRANSFER')).map(({ id }) => id),
    [24, 22],
  );
  assert.deepEqual(balances(), [1000, 0, 500]);
  assert.deepEqual(await getApi('/reports/account-balances'), balanceReports);
  assert.equal(await getApi(htmlRoute), originalHtml);
  const nextReport = await getApi('/reports/generate', reportParameters);
  assert.equal(nextReport.data.total_crc, savedReport.data.total_crc);
  assert.equal(nextReport.data.total_usd, savedReport.data.total_usd);
  assert.equal((await unlink(confirmed.body.id)).status, 200);
  assert.equal((await monthly('2026-01'))[0].total, -500);
  assert.equal((await history('2026-02', 'INCOME'))[0].id, 22);
  assert.deepEqual(ledger(), before);
});

test('classification uses SQLite indexes on both link endpoints', () => {
  installImportedTransferLinks(db);
  const query = `SELECT (${importedTransferCounterpart(db)}) FROM transactions t WHERE t.user_id = ?`;
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(1) as { detail: string }[];
  assert.ok(plan.some(({ detail }) => detail.includes('idx_imported_transfer_outflow')));
  assert.ok(plan.some(({ detail }) => detail.includes('idx_imported_transfer_inflow')));
});

test('project evidence is preserved and excluded during an active transfer link', async () => {
  const { installProjectMovements } = await import('../src/db/project');
  const { ProjectMovementsRepository } = await import('../src/repositories/project-movements.repo');
  installImportedTransferLinks(db);
  installProjectMovements(db);
  db.exec(`
    INSERT INTO project (id,user_id,title,created_at,updated_at)
      VALUES ('synthetic',1,'Synthetic project','2026-11-01','2026-11-01');
    INSERT INTO project_transaction_line (project_id,transaction_line_id,kind)
      SELECT 'synthetic',id,'expense' FROM transaction_line WHERE transaction_id=1;
  `);
  const projects = new ProjectMovementsRepository(db);
  const search = () =>
    projects.search('synthetic', 1, { kind: 'expense', transactionId: 1, page: 1 });
  const existing = () => projects.list('synthetic', 1, 1).items;
  assert.equal(search().total, 1);
  assert.equal(existing()[0].eligible, true);
  const confirmation = await confirm();
  assert.equal(confirmation.status, 200);
  assert.equal(search().total, 0);
  assert.equal(existing()[0].eligible, false);
  assert.equal([...projects.groups('synthetic', 1)][0].excluded, 1);
  assert.deepEqual(projects.linesForReport('synthetic', 1, 10), []);
  assert.equal((await unlink(confirmation.body.id)).status, 200);
  assert.equal(existing()[0].eligible, true);
});

test('candidate reads match exact owned legs, sort ties and page without creating a link', async () => {
  const candidateRequest = (id: number, query = 'userId=1') =>
    request(`/${id}/imported-transfer-candidates?${query}`);
  assert.equal((await candidateRequest(1)).status, 503);
  installImportedTransferLinks(db);
  db.exec(`
    WITH RECURSIVE numbers(id) AS (VALUES (41) UNION ALL SELECT id+1 FROM numbers WHERE id<51)
    INSERT INTO transactions(id,user_id,date,description,type)
      SELECT id,1,'2026-11-19','Synthetic ref T' || id,'INCOME' FROM numbers;
    INSERT INTO transaction_line(transaction_id,account_id,envelope_id,amount)
      SELECT id,2,2,500 FROM transactions WHERE id BETWEEN 41 AND 51;
    INSERT INTO transactions(id,user_id,date,description,type) VALUES
      (52,1,'2026-11-29','Outside default','INCOME'),(53,1,'2026-11-19','Malformed amount','INCOME');
    INSERT INTO transaction_line(transaction_id,account_id,envelope_id,amount) VALUES
      (52,2,2,500),(53,2,2,'not-an-amount');
  `);
  const original = ledger();
  const changes = db.prepare('SELECT total_changes() AS count').get();
  const first = await candidateRequest(1);
  assert.equal(first.status, 200);
  assert.equal(first.cache, 'no-store');
  assert.equal(first.body.anchor.accountName, 'Source');
  assert.deepEqual(
    first.body.items.map(({ id }: { id: number }) => id),
    [2, 41, 42, 43, 44, 45, 46, 47, 48, 49],
  );
  assert.equal(first.body.hasNext, true);
  assert.deepEqual(
    (await candidateRequest(1, 'userId=1&page=2')).body.items.map(({ id }: { id: number }) => id),
    [50, 51, 3],
  );
  assert.deepEqual((await candidateRequest(1, 'userId=1&days=0')).body.items, []);
  assert.equal((await candidateRequest(1, 'userId=1&days=15&q=Outside')).body.items[0].id, 52);
  assert.equal((await candidateRequest(1, 'userId=1&q=T46')).body.items[0].id, 46);
  assert.equal(
    (await candidateRequest(1, 'userId=1&q=49')).body.items[0].categoryName,
    'Synthetic category',
  );
  assert.equal((await candidateRequest(1, 'userId=1&days=31')).status, 400);
  assert.equal((await candidateRequest(1, 'userId=1&page=101')).status, 400);
  assert.deepEqual((await candidateRequest(7)).body, (await candidateRequest(999)).body);
  assert.equal((await candidateRequest(10)).status, 400);
  assert.deepEqual(ledger(), original);
  assert.deepEqual(links(), []);
  assert.deepEqual(db.prepare('SELECT total_changes() AS count').get(), changes);

  const { installBudgetPlans } = await import('../src/db/budget-plan');
  installBudgetPlans(db);
  db.exec(`
    CREATE TABLE budget_income_reserve (
      plan_id TEXT PRIMARY KEY NOT NULL REFERENCES budget_plan(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL CHECK(revision > 0),
      annotations_json TEXT NOT NULL
    );
    INSERT INTO budget_plan (id,user_id,month,document_json,revision,status)
      VALUES ('synthetic-evidence',1,'2026-11','{}',1,'draft');
    INSERT INTO budget_income_reserve (plan_id,revision,annotations_json)
      SELECT 'synthetic-evidence',1,json_array(json_object('origin',json_object('lineId',id)))
      FROM transaction_line WHERE transaction_id=3;
  `);
  assert.deepEqual((await candidateRequest(1, 'userId=1&q=Second')).body.items, []);
  assert.equal((await candidateRequest(3)).status, 409);
  assert.equal((await confirm(1, 3)).status, 409);

  const otherSession = await confirm(14, 2);
  assert.equal(otherSession.status, 200);
  assert.equal((await candidateRequest(2)).status, 409);
  assert.equal((await confirm()).status, 409);
  assert.deepEqual((await candidateRequest(1, 'userId=1&q=B500')).body.items, []);
  assert.equal((await unlink(otherSession.body.id)).status, 200);
  assert.equal(
    (await candidateRequest(14, 'userId=1&q=B500')).body.items[0].previousLinkId,
    otherSession.body.id,
  );
  assert.equal((await candidateRequest(2, 'userId=1&q=14')).body.items[0].id, 14);
  db.prepare('DELETE FROM transaction_line WHERE transaction_id = 53').run();
});

test('preview and durable import handle both bank orders, similar rows and a lost receipt', async () => {
  const { randomUUID } = await import('node:crypto');
  const { installImportedTransferImport } = await import('../src/db/imported-transfer-import');
  installImportedTransferLinks(db);
  const endpoint = '/imported-transfer-rows';
  const make = (date: string, debit: boolean) => ({
    userId: 1,
    date,
    amount: debit ? -500 : 500,
    type: debit ? 'EXPENSE' : 'INCOME',
    currency: 'CRC',
    accountId: debit ? 1 : 2,
    envelopeId: debit ? 1 : 2,
  });
  const post = (draft: ReturnType<typeof make>) => ({
    ...draft,
    requestId: randomUUID(),
    description: draft.amount < 0 ? 'Bank A different code' : 'Bank B credit K24',
    bankFormat: draft.amount < 0 ? 'grupo-mutual' : 'bac-credomatic',
    sourceReference: draft.amount > 0 ? 'K24' : undefined,
  });

  assert.equal((await request(endpoint + '/preview', make('2027-01-01', true))).status, 503);
  installImportedTransferImport(db);
  installImportedTransferImport(db);
  for (const [day, debitFirst] of [
    ['2027-01-01', true],
    ['2027-02-01', false],
  ] as const) {
    const first = make(day, debitFirst);
    const second = make(day, !debitFirst);
    const start = ledger().headers.length;
    const empty = await request(endpoint + '/preview', first);
    assert.equal(empty.status, 200);
    assert.equal(empty.cache, 'no-store');
    assert.deepEqual(empty.body.counterparts, []);
    assert.equal(ledger().headers.length, start);

    const firstPost = post(first);
    const [firstResult, retry] = await Promise.all([
      request(endpoint, firstPost),
      request(endpoint, firstPost),
    ]);
    assert.equal(firstResult.status, 200);
    assert.deepEqual(firstResult.body, retry.body);
    const firstId = firstResult.body.id;
    assert.equal((await detail(firstId)).body.importedTransferPending, true);
    assert.equal((await detail(firstId)).body.type, first.type);
    assert.deepEqual(
      (await request(endpoint + '/preview', first)).body.similar.map(
        (item: { id: number }) => item.id,
      ),
      [firstId],
    );
    assert.equal((await request(endpoint, post(first))).status, 409);
    assert.equal(
      (await request(endpoint, { ...firstPost, description: 'Altered retry' })).status,
      409,
    );
    assert.equal((await request(endpoint + '/preview', { ...first, userId: 2 })).status, 404);

    const preview = await request(endpoint + '/preview', second);
    assert.deepEqual(
      preview.body.counterparts.map((item: { id: number }) => item.id),
      [firstId],
    );
    const secondPost = post(second);
    const saved = await request(endpoint, secondPost);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const secondId = saved.body.id;
    assert.equal(ledger().headers.length, start + 2);
    assert.deepEqual((await request(endpoint, secondPost)).body, saved.body);
    assert.equal((await detail(secondId)).body.importedTransferPending, true);
    const linked = await confirm(debitFirst ? firstId : secondId, debitFirst ? secondId : firstId);
    assert.equal(linked.status, 200);
    assert.equal((await detail(secondId)).body.importedTransferPending, undefined);
    assert.equal(ledger().headers.length, start + 2);
    assert.equal((await request(endpoint, post(second))).status, 409);
  }
  assert.ok(
    db.prepare("SELECT 1 FROM imported_transfer_import WHERE source_reference='K24'").get(),
  );
});

test('a failed receipt rolls back the imported ledger row and can be retried', async (context) => {
  const { randomUUID } = await import('node:crypto');
  installImportedTransferLinks(db);
  const original = ledger();
  const prepare = db.prepare.bind(db);
  const fault = context.mock.method(db, 'prepare', (sql: string) => {
    if (sql.trimStart().startsWith('INSERT INTO imported_transfer_import')) {
      throw new Error('Synthetic receipt failure');
    }
    return prepare(sql);
  });
  const payload = {
    userId: 1,
    requestId: randomUUID(),
    bankFormat: 'grupo-mutual',
    description: 'New row',
    date: '2027-03-01',
    type: 'EXPENSE',
    accountId: 1,
    envelopeId: 1,
    currency: 'CRC',
    amount: -500,
  };
  try {
    assert.equal((await request('/imported-transfer-rows', payload)).status, 500);
    assert.deepEqual(ledger(), original);
  } finally {
    fault.mock.restore();
  }
  assert.equal((await request('/imported-transfer-rows', payload)).status, 200);
  assert.equal(ledger().headers.length, original.headers.length + 1);
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  if (db) db.close();
  fs.rmSync(directory, { recursive: true, force: true });
});
