import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { RequestHandler } from 'express';
import { z } from 'zod';

const accessFileSchema = z
  .array(
    z.strictObject({
      tokenSha256: z.string().regex(/^[a-f0-9]{64}$/),
      role: z.enum(['operator', 'viewer']),
    }),
  )
  .min(1)
  .max(100)
  .refine(
    (entries) => new Set(entries.map(({ tokenSha256 }) => tokenSha256)).size === entries.length,
  )
  .refine((entries) => entries.some(({ role }) => role === 'operator'));

export function diagnosticAccess(accessFile?: string, inline?: string): RequestHandler {
  let accounts: { digest: Buffer; role: 'operator' | 'viewer' }[] | undefined;
  try {
    // Only one source may authorize operators. Never fall back to stale permissions.
    let source = accessFile === undefined ? inline : undefined;
    if (accessFile && inline === undefined) {
      const stat = statSync(accessFile);
      if (stat.isFile() && stat.size <= 16_384) {
        source = readFileSync(accessFile, 'utf8');
      }
    }
    if (source && Buffer.byteLength(source) <= 16_384) {
      accounts = accessFileSchema
        .parse(JSON.parse(source))
        .map(({ tokenSha256, role }) => ({ digest: Buffer.from(tokenSha256, 'hex'), role }));
    }
  } catch {
    // Fail closed on missing or malformed operator configuration.
  }

  return (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!accounts) {
      res.status(503).json({ error: { code: 'DIAGNOSTIC_ACCESS_UNAVAILABLE' } });
      return;
    }

    const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(req.get('authorization') ?? '')?.[1];
    const digest = token ? createHash('sha256').update(token).digest() : undefined;
    const account = digest && accounts.find((entry) => timingSafeEqual(entry.digest, digest));
    if (!account) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="Zandaka diagnostics"');
      res.status(401).json({ error: { code: 'OPERATOR_AUTHENTICATION_REQUIRED' } });
      return;
    }
    if (account.role !== 'operator') {
      res.status(403).json({ error: { code: 'OPERATOR_ACCESS_REQUIRED' } });
      return;
    }
    next();
  };
}
