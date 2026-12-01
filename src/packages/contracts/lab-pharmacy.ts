import { z } from 'zod';

export type LabSlaStatus = 'ON_TRACK' | 'WARNING' | 'BREACHED';
export type ScheduleDispenseDecision = 'ALLOWED' | 'H1_REGISTER_REQUIRED' | 'TELECONSULT_SCHEDULE_X_BLOCKED';

export const emptyInput = z.strictObject({});
export const labOrderInput = z.strictObject({
  patient_id: z.uuid(),
  visit_id: z.uuid(),
  test_code: z.string().min(1).max(60).regex(/^[A-Z0-9_-]+$/),
});
export const labSampleInput = z.strictObject({ sample_barcode: z.string().min(3).max(80).regex(/^[A-Za-z0-9-]+$/) });
export const labResultDraftInput = z.strictObject({
  result_value: z.number().finite().optional(),
  result_text: z.string().trim().min(1).max(500).optional(),
  unit: z.string().min(1).max(40),
}).refine(input => input.result_value !== undefined || input.result_text !== undefined, 'A numeric result or text result is required');
export const pharmacyDispenseInput = z.strictObject({
  patient_id: z.uuid(),
  visit_id: z.uuid(),
  patient_address: z.string().trim().min(1).max(240),
  items: z.array(z.strictObject({ sku: z.string().min(1).max(60), quantity: z.number().int().positive().max(9999) })).min(1).max(20),
});
export const pharmacyStockReceiptInput = z.strictObject({
  sku: z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_-]+$/),
  batch_no: z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9._/-]+$/),
  expiry_date: z.iso.date(),
  mrp_paise: z.number().int().positive().max(100_000_000),
  purchase_paise: z.number().int().nonnegative().max(100_000_000),
  quantity: z.number().int().positive().max(100_000),
});
export const pharmacyReturnInput = z.strictObject({
  patient_id: z.uuid(),
  batch_id: z.uuid(),
  quantity: z.number().int().positive().max(9999),
  reason: z.string().trim().min(1).max(240),
});
export const pharmacyReturnInspectInput = z.strictObject({
  decision: z.enum(['APPROVED', 'REJECTED']),
});

export interface FefoBatch {
  id: string;
  expiryDate: string;
  qtyOnHand: number;
  quarantined: boolean;
}

export interface FefoPick {
  batchId: string;
  quantity: number;
}

export const labSlaStatus = (collectedAt: string, tatTargetMinutes: number, now: string): LabSlaStatus => {
  const start = Date.parse(collectedAt);
  const current = Date.parse(now);
  if (!Number.isFinite(start) || !Number.isFinite(current) || tatTargetMinutes <= 0) {
    throw new Error('Invalid lab TAT inputs');
  }
  const elapsedRatio = (current - start) / (tatTargetMinutes * 60_000);
  if (elapsedRatio >= 0.9) {
    return 'BREACHED';
  }
  if (elapsedRatio >= 0.75) {
    return 'WARNING';
  }
  return 'ON_TRACK';
};

export const fefoPickBatches = (batches: FefoBatch[], quantity: number, today: string): FefoPick[] => {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new Error('Dispense quantity must be positive');
  }
  const eligible = batches
    .filter(batch => !batch.quarantined && batch.qtyOnHand > 0 && batch.expiryDate > today)
    .sort((left, right) => left.expiryDate.localeCompare(right.expiryDate) || left.id.localeCompare(right.id));
  if (eligible.length === 0) {
    throw new Error('No sellable batch');
  }
  const picks: FefoPick[] = [];
  let remaining = quantity;
  for (const batch of eligible) {
    if (remaining === 0) {
      break;
    }
    const take = Math.min(batch.qtyOnHand, remaining);
    picks.push({ batchId: batch.id, quantity: take });
    remaining -= take;
  }
  if (remaining > 0) {
    throw new Error('Insufficient sellable stock');
  }
  return picks;
};

export const scheduleDispenseGuard = (scheduleClass: 'OTC' | 'H' | 'H1' | 'X', teleconsult: boolean): ScheduleDispenseDecision => {
  if (scheduleClass === 'X' && teleconsult) {
    return 'TELECONSULT_SCHEDULE_X_BLOCKED';
  }
  if (scheduleClass === 'H1') {
    return 'H1_REGISTER_REQUIRED';
  }
  return 'ALLOWED';
};
