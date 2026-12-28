import db from '../db/db';
import { correctionsReady } from '../db/transaction-correction';

// The single-user Web uses ledger 1. Never infer an actor from request data.
export function configuredOwner() {
  // Do not silently open previously credentialed installations.
  if (
    process.env.ZANDAKA_CORRECTIONS_ENABLED === 'false' ||
    process.env.ZANDAKA_CORRECTION_TOKEN_SHA256 ||
    process.env.ZANDAKA_CORRECTION_ACTOR ||
    process.env.ZANDAKA_CORRECTION_USER_ID
  )
    return null;
  return correctionsReady(db) ? { userId: 1, actor: 'Acceso local' } : null;
}
export function correctionsEnabled(userId: number) {
  return configuredOwner()?.userId === userId;
}
