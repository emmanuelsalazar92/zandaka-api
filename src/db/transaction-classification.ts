import type { Database } from 'better-sqlite3';
import { importedTransferLinksReady } from './imported-transfer-link';

/** SQL for queries using transactions as t. Null preserves the legacy projection. */
export function importedTransferCounterpart(db: Database): string {
  if (!importedTransferLinksReady(db)) return 'NULL';
  return `(
    SELECT CASE WHEN link.outflow_id = t.id THEN link.inflow_id ELSE link.outflow_id END
    FROM imported_transfer_link link
    WHERE link.user_id = t.user_id AND link.unlinked_at IS NULL
      AND (link.outflow_id = t.id OR link.inflow_id = t.id)
    LIMIT 1
  )`;
}
