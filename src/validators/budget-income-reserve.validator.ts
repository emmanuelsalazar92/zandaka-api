import { z } from 'zod';
import { planIdentitySchema } from './budget-plan.validator';

const id = z.number().int().positive().safe();
const reference = z.object({ transactionId: id, lineId: id }).strict();
const amount = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,12})(?:\.[0-9]{1,2})?$/)
  .refine((value) => Number(value) > 0);
const event = z
  .object({
    kind: z.enum(['transfer', 'fx']),
    debit: reference,
    credit: reference,
    amount,
  })
  .strict();
export const incomeReserveAnnotations = z
  .array(
    z
      .object({
        origin: reference,
        amount,
        locationUnverified: z.boolean(),
        events: z.array(event).max(30),
      })
      .strict(),
  )
  .max(24);
export type IncomeReserveAnnotations = z.infer<typeof incomeReserveAnnotations>;
export const saveIncomeReserveSchema = planIdentitySchema.pick({ params: true }).extend({
  body: z
    .object({
      userId: id,
      planRevision: id,
      revision: z.number().int().nonnegative().safe(),
      annotations: incomeReserveAnnotations,
    })
    .strict(),
});
