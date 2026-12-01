import { describe, expect, it } from 'vitest';
import { cashPaymentInput, finalizeInput, invoiceInput, lineTotals, taxSplit, webhookInput } from '../../src/packages/contracts/billing';
import { escapeLike, likeContains } from '../../src/apps/api/sql';

describe('billing contracts and GST math', () => {
  it('derives integer-paise tax for nil, 5% and 18% lines', () => {
    expect(lineTotals(1, 50000, 0)).toEqual({ subtotal: 50000, tax: 0, total: 50000 });
    expect(lineTotals(2, 10000, 500)).toEqual({ subtotal: 20000, tax: 1000, total: 21000 });
    expect(lineTotals(1, 100000, 1800)).toEqual({ subtotal: 100000, tax: 18000, total: 118000 });
  });
  it('splits an odd paise tax into CGST and SGST without losing a paise', () => {
    expect(taxSplit(101)).toEqual({ cgst: 50, sgst: 51 });
    expect(taxSplit(0)).toEqual({ cgst: 0, sgst: 0 });
  });
  it('rejects caller-supplied prices, tenancy and malformed payments', () => {
    const visit_id = '11111111-1111-4111-8111-111111111111';
    expect(invoiceInput.safeParse({ visit_id, lines: [{ code: 'CONS_OPD', quantity: 1 }] }).success).toBe(true);
    expect(invoiceInput.safeParse({ visit_id, tenant_id: 'forged', lines: [{ code: 'CONS_OPD', quantity: 1 }] }).success).toBe(false);
    expect(invoiceInput.safeParse({ visit_id, lines: [{ code: 'CONS_OPD', quantity: 1, unit_price_paise: 1 }] }).success).toBe(false);
    expect(cashPaymentInput.safeParse({ invoice_id: visit_id, amount_paise: 0 }).success).toBe(false);
    expect(finalizeInput.safeParse({ expected_version: 0 }).success).toBe(false);
  });
  it('requires a signed provider event identity and supported states', () => {
    const event = { provider: 'sandbox', provider_event_id: 'evt-1', order_id: 'order_1', status: 'CAPTURED', amount_paise: 50000 };
    expect(webhookInput.safeParse(event).success).toBe(true);
    expect(webhookInput.safeParse({ ...event, status: 'UNKNOWN' }).success).toBe(false);
    expect(webhookInput.safeParse({ ...event, payment_id: 123 }).success).toBe(false);
  });
  it('escapes ILIKE wildcards so user text stays literal', () => {
    expect(escapeLike('%_')).toBe('\\%\\_');
    expect(likeContains('50%')).toBe('%50\\%%');
  });
});
