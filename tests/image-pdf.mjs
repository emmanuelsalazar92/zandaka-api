import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import puppeteer from 'puppeteer';
import { installProjectMovements } from '../dist/db/project.js';

// The build runs this file in a network-isolated container with only loopback available.
if (process.platform === 'linux') {
  assert.equal(process.getuid(), 501);
  assert.equal(process.getgid(), 20);
  assert.equal(process.env.HOME, '/');
  const chrome = await puppeteer.executablePath();
  await access(chrome, constants.X_OK | constants.R_OK);
  await assert.rejects(access(chrome, constants.W_OK), { code: 'EACCES' });
}

const directory = await mkdtemp(join(tmpdir(), 'zandaka-pdf-test-'));
process.env.DB_PATH = join(directory, 'synthetic.db');
process.env.ZANDAKA_PROJECT_OWNER_ID = '1';
const seed = new Database(process.env.DB_PATH);
let server;
let db;
try {
  seed.exec(await readFile(new URL('./fixtures/legacy-money-v0.sql', import.meta.url), 'utf8'));
  installProjectMovements(seed);
  seed.exec(`
    INSERT INTO user(id, name, base_currency) VALUES (1, 'QA', 'CRC');
    INSERT INTO report_snapshot(id, user_id, report_month, base_currency, total_crc, notes)
      VALUES (1, 1, '2026-03', 'CRC', 125, 'Prueba ₡125');
  `);
  seed.close();
  // Import after choosing the temporary database. Both routes use the compiled API.
  ({ db } = await import('../dist/db/db.js'));
  const { createApp } = await import('../dist/app.js');
  const { ProjectService } = await import('../dist/services/project.service.js');
  const project = new ProjectService(db, 1).create('Construcción ₡125');
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';

  const launch = puppeteer.launch.bind(puppeteer);
  let browser;
  puppeteer.launch = async (options) => {
    browser = await launch(options);
    return browser;
  };
  for (const route of ['reports/1/pdf', 'projects/' + project.id + '/pdf']) {
    browser = undefined;
    const response = await fetch(base + route, { signal: AbortSignal.timeout(60000) });
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    const pdf = Buffer.from(await response.arrayBuffer());
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdf.subarray(-1024).includes('%%EOF'));
    assert.equal(browser.connected, false);
    const child = browser.process();
    assert.ok(child.exitCode !== null || child.signalCode !== null);
    console.log(route.split('/')[0] + ' PDF verified');
  }
} finally {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  if (seed.open) seed.close();
  db?.close();
  await rm(directory, { recursive: true, force: true });
}
