import { z } from 'zod';
import db from '../db/db';
import { correctionsReady } from '../db/transaction-correction';
export function configuredOwner() {
  const config = z
    .object({
      userId: z.coerce.number().int().positive().safe(),
      actor: z.string().trim().min(1).max(80),
      tokenSha256: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .safeParse({
      userId: process.env.ZANDAKA_CORRECTION_USER_ID,
      actor: process.env.ZANDAKA_CORRECTION_ACTOR,
      tokenSha256: process.env.ZANDAKA_CORRECTION_TOKEN_SHA256,
    });
  return config.success && correctionsReady(db) ? config.data : null;
}
export function correctionsEnabled(userId: number) {
  return configuredOwner()?.userId === userId;
}
