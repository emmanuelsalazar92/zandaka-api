import Database from 'better-sqlite3';
import { installCorrections } from '../db/transaction-correction';

const [flag, file, ...extra] = process.argv.slice(2);
if (flag !== '--db' || !file || extra.length)
  throw new Error('Expected --db <existing SQLite file>');
const db = new Database(file, { fileMustExist: true });
try {
  db.pragma('foreign_keys=ON');
  db.prepare('SELECT id, user_id FROM transactions LIMIT 0').all();
  db.prepare('SELECT id, transaction_id FROM transaction_line LIMIT 0').all();
  installCorrections(db);
  console.log('Transaction correction storage ready.');
} finally {
  db.close();
}
