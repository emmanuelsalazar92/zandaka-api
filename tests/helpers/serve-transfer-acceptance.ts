import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installImportedTransferImport } from '../../src/db/imported-transfer-import';
import { installImportedTransferLinks } from '../../src/db/imported-transfer-link';
import { createSyntheticDb } from './synthetic-db';

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zandaka-transfer-acceptance-'));
  const file = path.join(directory, 'synthetic.db');
  createSyntheticDb(file);
  process.env.DB_PATH = file;
  process.env.CORS_ORIGINS = 'http://127.0.0.1:3313';
  const { db } = await import('../../src/db/db');
  const { createApp } = await import('../../src/app');
  installImportedTransferLinks(db);
  installImportedTransferImport(db);
  db.exec(`
    INSERT INTO user(id,name,base_currency) VALUES (1,'Perfil sintético','CRC'), (2,'Fuera de alcance','CRC');
    INSERT INTO institution(id,user_id,name,type) VALUES (1,1,'Banco sintético A','BANK'),(2,1,'Banco sintético B','BANK');
    INSERT INTO account(id,user_id,institution_id,name,currency) VALUES
      (1,1,1,'Cuenta A enero','CRC'),(2,1,2,'Cuenta B febrero','CRC'),
      (3,1,1,'Cuenta A abril','CRC'),(4,1,2,'Cuenta B abril','CRC'),
      (5,1,1,'Cuenta USD','USD'),(6,1,2,'Cuenta alternativa CRC','CRC');
    INSERT INTO category(id,user_id,name) VALUES (1,1,'Sobre sintético');
    INSERT INTO account_envelope(id,account_id,category_id) SELECT id,id,1 FROM account;
    INSERT INTO transactions(id,user_id,date,description,type) VALUES
      (1,1,'2026-01-01','Apertura enero','ADJUSTMENT'),
      (2,1,'2026-04-01','Apertura abril','ADJUSTMENT'),
      (3,1,'2026-04-10','Cargo con comisión','EXPENSE'),
      (4,1,'2026-04-10','Salida en USD','EXPENSE'),
      (5,1,'2026-04-10','Otra salida por el mismo importe','EXPENSE');
    INSERT INTO transaction_line(transaction_id,account_id,envelope_id,amount) VALUES
      (1,1,1,1500),(2,3,3,1500),(3,6,6,-501),(4,5,5,-500),(5,6,6,-500);
  `);
  const app = createApp();
  app.get('/api/__transfer_acceptance', (_req, res) => res.json({ synthetic: true }));
  const server = app.listen(3312, '127.0.0.1', (error) => {
    if (error) throw error;
  });
  const close = () => {
    server.close(() => {
      db.close();
      fs.rmSync(directory, { recursive: true, force: true });
    });
    server.closeAllConnections();
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

void main();
