import { z } from 'zod';

export const invoiceLineInput = z.strictObject({
  code: z.string().trim().min(1).max(40),
  quantity: z.number().int().min(1).max(1000),
});

export const invoiceInput = z.strictObject({
  visit_id: z.uuid(),
  lines: z.array(invoiceLineInput).min(1).max(50),
});

export const finalizeInput = z.strictObject({
  expected_version: z.number().int().min(1),
});

export const cashPaymentInput = z.strictObject({
  invoice_id: z.uuid(),
  amount_paise: z.number().int().min(1).max(100_000_000),
});

export const orderInput = z.strictObject({ invoice_id: z.uuid() });

// Sandbox provider event. Production adapters map Razorpay/PhonePe payloads into this shape.
export const webhookInput = z.strictObject({
  provider: z.string().trim().min(1).max(40),
  provider_event_id: z.string().trim().min(1).max(100),
  order_id: z.string().trim().min(1).max(100),
  payment_id: z.string().trim().max(100).optional(),
  status: z.enum(['CREATED', 'PENDING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUNDED']),
  amount_paise: z.number().int().min(0).max(100_000_000),
});

export type InvoiceRequest = z.infer<typeof invoiceInput>;
export type FinalizeRequest = z.infer<typeof finalizeInput>;
export type CashPaymentRequest = z.infer<typeof cashPaymentInput>;
export type OrderRequest = z.infer<typeof orderInput>;
export type WebhookEvent = z.infer<typeof webhookInput>;

// Pure integer-paise GST math shared by the API and unit tests.
export function lineTotals(quantity: number, unitPricePaise: number, rateBps: number) {
  const subtotal = quantity * unitPricePaise;
  const tax = Math.round((subtotal * rateBps) / 10_000);
  return { subtotal, tax, total: subtotal + tax };
}

export function taxSplit(taxPaise: number) {
  const cgst = Math.floor(taxPaise / 2);
  return { cgst, sgst: taxPaise - cgst };
}
