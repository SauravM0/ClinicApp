import { describe, expect, it } from 'vitest';
import {
  fefoPickBatches,
  labSlaStatus,
  scheduleDispenseGuard,
  pharmacyStockReceiptInput,
} from '../../src/packages/contracts/lab-pharmacy';

describe('Lab TAT and pharmacy FEFO contracts', () => {
  it('flags warning at 75% and breach at 90% of per-test TAT', () => {
    const collectedAt = '2026-01-01T00:00:00.000Z';
    expect(labSlaStatus(collectedAt, 90, '2026-01-01T01:00:00.000Z')).toBe('ON_TRACK');
    expect(labSlaStatus(collectedAt, 90, '2026-01-01T01:07:30.000Z')).toBe('WARNING');
    expect(labSlaStatus(collectedAt, 90, '2026-01-01T01:21:00.000Z')).toBe('BREACHED');
  });

  it('picks FEFO batches by expiry then id and refuses unusable stock', () => {
    const batches = [
      { id: 'b-later', expiryDate: '2027-01-01', qtyOnHand: 5, quarantined: false },
      { id: 'b-sooner', expiryDate: '2026-12-01', qtyOnHand: 3, quarantined: false },
      { id: 'b-expired', expiryDate: '2026-11-30', qtyOnHand: 9, quarantined: false },
      { id: 'b-held', expiryDate: '2027-02-01', qtyOnHand: 9, quarantined: true },
    ];
    expect(fefoPickBatches(batches, 4, '2026-11-30')).toEqual([
      { batchId: 'b-sooner', quantity: 3 },
      { batchId: 'b-later', quantity: 1 },
    ]);
    expect(() => fefoPickBatches(batches, 9, '2026-11-30')).toThrow('Insufficient sellable stock');
    expect(() => fefoPickBatches([batches[2]!], 1, '2026-11-30')).toThrow('No sellable batch');
  });

  it('blocks Schedule X teleconsult and requires an H1 register entry', () => {
    expect(scheduleDispenseGuard('X', true)).toBe('TELECONSULT_SCHEDULE_X_BLOCKED');
    expect(scheduleDispenseGuard('H1', false)).toBe('H1_REGISTER_REQUIRED');
    expect(scheduleDispenseGuard('H', false)).toBe('ALLOWED');
  });

  it('validates clinic goods-receipt values before any stock mutation', () => {
    const receipt={sku:'SYN-PARA',batch_no:'B-2026/01',expiry_date:'2028-05-31',mrp_paise:12500,purchase_paise:8000,quantity:24};
    expect(pharmacyStockReceiptInput.parse(receipt)).toEqual(receipt);
    expect(()=>pharmacyStockReceiptInput.parse({...receipt,quantity:0})).toThrow();
    expect(()=>pharmacyStockReceiptInput.parse({...receipt,batch_no:'<script>'})).toThrow();
  });
});
