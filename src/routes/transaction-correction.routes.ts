import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { configuredOwner } from '../middlewares/correction-access';
import { MoneyError } from '../utils/money';
import {
  applyCorrection,
  changeSchema,
  CorrectionError,
  correctionHistory,
  previewCorrection,
} from '../services/transaction-correction';

const router = Router();
const confirmSchema = changeSchema.extend({ confirmation: z.string().regex(/^[a-f0-9]{64}$/) });
for (const operation of ['history', 'preview', 'confirm'] as const) {
  const route = router.route(
    operation === 'history' ? '/:id/corrections' : '/:id/corrections/' + operation,
  );
  const method = operation === 'history' ? 'get' : 'post';
  route[method]((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = configuredOwner();
    if (!config) return res.status(503).json({ code: 'NOT_READY' });
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('authorization') ?? '')?.[1];
    if (
      !token ||
      !timingSafeEqual(
        createHash('sha256').update(token).digest(),
        Buffer.from(config.tokenSha256, 'hex'),
      )
    )
      return res.status(401).json({ code: 'UNAUTHORIZED' });
    const owner = { userId: config.userId, actor: config.actor };
    try {
      const id = z.coerce.number().int().positive().safe().parse(req.params.id);
      if (operation === 'history') return res.json(correctionHistory(id, owner.userId));
      if (operation === 'preview')
        return res.json(previewCorrection(id, owner, changeSchema.parse(req.body)));
      const { confirmation, ...change } = confirmSchema.parse(req.body);
      return res.json(applyCorrection(id, owner, change, confirmation));
    } catch (error) {
      if (error instanceof CorrectionError)
        return res.status(error.message === 'NOT_FOUND' ? 404 : 409).json({ code: error.message });
      if (error instanceof MoneyError || error instanceof z.ZodError)
        return res.status(400).json({ code: 'INVALID_INPUT' });
      return res.status(500).json({ code: 'CORRECTION_FAILED' });
    }
  });
}
export default router;
