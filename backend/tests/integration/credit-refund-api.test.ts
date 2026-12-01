import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { loadEnvFile } from 'node:process';
import { createApp } from '../../apps/api/app';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();

let app: Awaited<ReturnType<typeof createApp>>;
let origin = '';
let reception = '';
let billing = '';
let admin = '';
let invoiceId = '';
let paymentId = '';
let creditNoteId = '';
let refundId = '';
let creditLineId = '';

async function call(method: string, path: string, token?: string, body?: unknown, key?: string) {
  const response = await fetch(origin + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

async function login(email: string) {
  const response = await call('POST', '/api/v1/auth/login', undefined, {
    email, password: process.env.DEMO_PASSWORD, branchCode: 'A1',
  });
  expect(response.status).toBe(201);
  return response.body.token as string;
}

beforeAll(async () => {
  execFileSync('node', ['scripts/setup.mjs', '--test'], { stdio: 'ignore' });
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  reception = await login('reception@alpha.test');
  billing = await login('billing@alpha.test');
  admin = await login('admin@alpha.test');
});

afterAll(async () => { await app?.close(); });

describe('credit-note and patient-payment refund workflow', () => {
  it('credits returned invoice quantity, reserves and reconciles a partial refund once', async () => {
    const patient = await call('POST', '/api/v1/patients', reception, { name: 'Synthetic Refund Patient' }, 'refund-patient');
    const visit = await call('POST', '/api/v1/visits/check-in', reception, { patient_id: patient.body.id }, 'refund-visit');
    const draft = await call('POST', '/api/v1/invoices', billing, {
      visit_id: visit.body.id,
      lines: [{ code: 'CONS_OPD', quantity: 1 }, { code: 'MED_RETAIL_5', quantity: 2 }],
    }, 'refund-invoice');
    expect(draft.status).toBe(201);
    invoiceId = draft.body.id as string;
    creditLineId = (draft.body.lines as { service_code: string; id: string }[]).find(line => line.service_code === 'MED_RETAIL_5')!.id;
    const finalized = await call('POST', `/api/v1/invoices/${invoiceId}/finalize`, billing, { expected_version: draft.body.version }, 'refund-finalize');
    expect(finalized.status).toBe(201);
    const payment = await call('POST', '/api/v1/payments/cash', billing, { invoice_id: invoiceId, amount_paise: 71_000 }, 'refund-cash');
    expect(payment.status).toBe(201);
    paymentId = payment.body.id as string;

    const credit = await call('POST', `/api/v1/invoices/${invoiceId}/credit-notes`, billing, {
      reason: 'One unopened retail medicine pack returned',
      lines: [{ invoice_line_id: creditLineId, quantity: 1 }],
    }, 'refund-credit-note');
    expect(credit.status).toBe(201);
    expect(credit.body.amount_paise).toBe(10_500);
    expect(credit.body.credit_note_no).toMatch(/^CN\/A1\/\d{2}-\d{2}\/\d{6}$/);
    creditNoteId = credit.body.id as string;

    const overCredit = await call('POST', `/api/v1/invoices/${invoiceId}/credit-notes`, billing, {
      reason: 'Attempt to credit more units than were invoiced',
      lines: [{ invoice_line_id: creditLineId, quantity: 2 }],
    }, 'refund-credit-over');
    expect(overCredit.status).toBe(422);

    const refund = await call('POST', `/api/v1/payments/${paymentId}/refunds`, billing, {
      credit_note_id: creditNoteId, amount_paise: 10_500,
    }, 'refund-request');
    expect(refund.status).toBe(201);
    expect(refund.body.status).toBe('PENDING');
    refundId = refund.body.id as string;
    const overRefund = await call('POST', `/api/v1/payments/${paymentId}/refunds`, billing, {
      credit_note_id: creditNoteId, amount_paise: 1,
    }, 'refund-over');
    expect(overRefund.status).toBe(422);
    expect((await call('POST', `/api/v1/refunds/${refundId}/reconcile`, reception, {
      decision: 'SUCCEEDED', provider_reference: 'SYNTH-REFUND-UTR-1',
    }, 'refund-reconcile-denied')).status).toBe(403);

    const reconciled = await call('POST', `/api/v1/refunds/${refundId}/reconcile`, admin, {
      decision: 'SUCCEEDED', provider_reference: 'SYNTH-REFUND-UTR-1',
    }, 'refund-reconcile-success');
    expect(reconciled.status).toBe(201);
    expect(reconciled.body.decision).toBe('SUCCEEDED');
    expect((await call('POST', `/api/v1/refunds/${refundId}/reconcile`, admin, {
      decision: 'SUCCEEDED', provider_reference: 'SYNTH-REFUND-UTR-2',
    }, 'refund-reconcile-again')).status).toBe(409);

    const invoices = await call('GET', '/api/v1/invoices', billing);
    expect((invoices.body as { id: string; paid_paise: number; credited_paise: number; balance_paise: number }[])
      .find(invoice => invoice.id === invoiceId)).toMatchObject({ paid_paise: 60_500, credited_paise: 10_500, balance_paise: 0 });
  });
});
