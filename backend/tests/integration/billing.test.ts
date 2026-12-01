import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { loadEnvFile } from 'node:process';
import { createHmac } from 'node:crypto';
import { Pool } from 'pg';
import { createApp } from '../../apps/api/app';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();
const adminUrl = new URL(process.env.DATABASE_ADMIN_URL!);
adminUrl.pathname = '/clinic_test';

let app: Awaited<ReturnType<typeof createApp>>;
let origin: string;
let reception = '';
let billing = '';
let beta = '';
let visitId = '';
let invoiceId = '';
let orderId = '';
let providerOrderId = '';
const runtime = new Pool({ connectionString: process.env.DATABASE_URL });
const admin = new Pool({ connectionString: adminUrl.toString() });

type Json = Record<string, unknown>;
async function request(path: string, token?: string, body?: unknown, key?: string) {
  const res = await fetch(origin + path, { method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* keep raw text */ }
  return { status: res.status, body: parsed as Json };
}
async function login(email: string, branchCode: string) {
  const res = await request('/auth/login', undefined, { email, password: process.env.DEMO_PASSWORD, branchCode });
  expect(res.status).toBe(201);
  return (res.body as { token: string }).token;
}
const sign = (raw: string) => createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET ?? 'local-sandbox-webhook-secret').update(raw).digest('hex');
async function webhook(event: Record<string, unknown>, signature?: string) {
  const raw = JSON.stringify(event);
  const res = await fetch(`${origin}/payments/webhook`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Payment-Signature': signature ?? sign(raw) }, body: raw });
  const text = await res.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* keep raw text */ }
  return { status: res.status, body: parsed as Json };
}
function istDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(Date.now() + offsetDays * 86400000));
  const value = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}
function todayIst() { return istDate(); }
async function webhookWithSecret(event: Record<string, unknown>, secret: string) {
  const raw = JSON.stringify(event);
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  const res = await fetch(`${origin}/payments/webhook`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Payment-Signature': signature }, body: raw });
  const text = await res.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* keep raw text */ }
  return { status: res.status, body: parsed as Json };
}
async function freshFinalizedInvoice(label: string, lines: { code: string; quantity: number }[] = [{ code: 'CONS_OPD', quantity: 1 }]) {
  const patient = await request('/patients', reception, { name: label, gender: 'unknown' }, `${label}-patient`);
  const visit = await request('/visits/check-in', reception, { patient_id: (patient.body as { id: string }).id }, `${label}-visit`);
  const created = await request('/invoices', billing, { visit_id: (visit.body as { id: string }).id, lines }, `${label}-invoice`);
  expect(created.status).toBe(201);
  const id = (created.body as { id: string }).id;
  const finalized = await request(`/invoices/${id}/finalize`, billing, { expected_version: 1 }, `${label}-finalize`);
  expect(finalized.status).toBe(201);
  return { invoiceId: id, invoiceNo: (finalized.body as { invoice_no: string }).invoice_no, finalized: finalized.body };
}

beforeAll(async () => {
  execFileSync('node', ['scripts/setup.mjs', '--test'], { stdio: 'ignore' });
  app = await createApp(); await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  reception = await login('reception@alpha.test', 'A1');
  billing = await login('billing@alpha.test', 'A1');
  beta = await login('reception@beta.test', 'B1');
  const patient = await request('/patients', reception, { name: 'Synthetic Billing', gender: 'female' }, 'billing-patient');
  const visit = await request('/visits/check-in', reception, { patient_id: (patient.body as { id: string }).id }, 'billing-visit');
  visitId = (visit.body as { id: string }).id;
});
afterAll(async () => { await app?.close(); await runtime.end(); await admin.end(); });

describe('OPD billing, GST, split UPI and Tally export on real PostgreSQL', () => {
  it('exposes only server-priced services and rejects unauthorized invoice creation', async () => {
    const services = (await request('/billing/services', billing)).body as { code: string; default_price_paise: number; tax_rule_code: string }[];
    expect(services.find(s => s.code === 'CONS_OPD')).toMatchObject({ default_price_paise: 50000, tax_rule_code: 'CONS_OPD' });
    expect(services.find(s => s.code === 'MED_RETAIL_5')).toMatchObject({ default_price_paise: 10000, tax_rule_code: 'MED_RETAIL_5' });
    expect((await request('/invoices', reception, { visit_id: visitId, lines: [{ code: 'CONS_OPD', quantity: 1 }] }, 'forbidden-invoice')).status).toBe(403);
  });

  it('derives nil and 5% GST server-side and ignores client-supplied prices (OPD-01/05)', async () => {
    const body = { visit_id: visitId, lines: [{ code: 'CONS_OPD', quantity: 1 }, { code: 'MED_RETAIL_5', quantity: 2 }] };
    const created = await request('/invoices', billing, body, 'billing-invoice-1');
    expect(created.status).toBe(201);
    invoiceId = (created.body as { id: string }).id;
    expect(created.body).toMatchObject({ subtotal_paise: 70000, tax_paise: 1000, total_paise: 71000, status: 'DRAFT' });
    expect((created.body as { lines: { tax_rate_bps: number }[] }).lines.map(l => l.tax_rate_bps)).toEqual([0, 500]);
    expect((await request('/invoices', billing, body, 'billing-invoice-1')).body.id).toBe(invoiceId);
    expect((await request('/invoices', billing, { ...body, lines: [{ code: 'CONS_OPD', quantity: 1, unit_price_paise: 1 }] }, 'price-forge')).status).toBe(400);
    expect((await request('/invoices', beta, body, 'beta-forge')).status).toBe(403);
  });

  it('finalizes with a branch fiscal-year invoice number and guards stale versions', async () => {
    const stale = await request(`/invoices/${invoiceId}/finalize`, billing, { expected_version: 99 }, 'finalize-stale');
    expect(stale.status).toBe(409);
    const finalized = await request(`/invoices/${invoiceId}/finalize`, billing, { expected_version: 1 }, 'finalize-1');
    expect(finalized.status).toBe(201);
    expect((finalized.body as { invoice_no: string }).invoice_no).toMatch(/^INV\/A1\/\d{2}-\d{2}\/000001$/);
    expect((finalized.body as { status: string; version: number }).status).toBe('FINALIZED');
  });

  it('records a cash split and creates a pending sandbox UPI order for the balance (OPD-11)', async () => {
    const cash = await request('/payments/cash', billing, { invoice_id: invoiceId, amount_paise: 21000 }, 'cash-1');
    expect(cash.status).toBe(201);
    expect((cash.body as { invoice: { status: string; paid_paise: number } }).invoice).toMatchObject({ status: 'PARTIALLY_PAID', paid_paise: 21000 });
    const order = await request('/payments/orders', billing, { invoice_id: invoiceId }, 'upi-order-1');
    expect(order.status).toBe(201);
    expect(order.body).toMatchObject({ status: 'PENDING', amount_paise: 50000, sandbox: true });
    orderId = (order.body as { id: string }).id;
    providerOrderId = (order.body as { provider_order_id: string }).provider_order_id;
    expect(order.body.upi_uri).toContain(`am=500.00`);
    expect(order.body.upi_uri).toContain(`tr=${providerOrderId}`);
  });

  it('accepts only signed, deduplicated webhooks and never regresses a captured payment (OPD-11)', async () => {
    const event = { provider: 'sandbox', provider_event_id: 'evt-capture-1', order_id: providerOrderId, payment_id: 'pay_sandbox_1', status: 'CAPTURED', amount_paise: 50000 };
    expect((await webhook(event, '0'.repeat(64))).status).toBe(401);
    const captured = await webhook(event);
    expect(captured.body).toMatchObject({ received: true, duplicate: false, outcome: 'CAPTURED' });
    const invoices = (await request('/invoices', billing)).body as { id: string; status: string; paid_paise: number }[];
    expect(invoices.find(invoice => invoice.id === invoiceId)).toMatchObject({ status: 'PAID', paid_paise: 71000 });
    expect((await webhook(event)).body.duplicate).toBe(true);
    expect((await webhook({ ...event, provider_event_id: 'evt-auth-late', status: 'AUTHORIZED' })).body.outcome).toBe('NOOP');
    expect((await webhook({ ...event, provider_event_id: 'evt-fail-late', status: 'FAILED' })).body.outcome).toBe('NOOP');
    expect((await webhook({ ...event, provider_event_id: 'evt-refund-late', status: 'REFUNDED' })).body.outcome).toBe('NOOP');
    const payment = await admin.query('SELECT status,captured_at FROM payment WHERE id=$1', [orderId]);
    expect(payment.rows[0].status).toBe('CAPTURED');
    expect(payment.rows[0].captured_at).not.toBeNull();
    const audit = (await request('/audit', billing)).body as { action: string; entity_id: string }[];
    expect(audit.some(a => a.action === 'PAYMENT_WEBHOOK_CAPTURED' && a.entity_id === orderId)).toBe(true);
    const inbox = await admin.query('SELECT count(*)::int AS n FROM webhook_inbox');
    expect(inbox.rows[0].n).toBe(4);
  });

  it('exports consolidated TallyPrime XML only for billing/admin and keeps tenant scope', async () => {
    expect((await request(`/exports/tally?date=${todayIst()}`, reception)).status).toBe(403);
    expect((await request('/invoices', beta)).body).toEqual([]);
    const res = await fetch(`${origin}/exports/tally?date=${todayIst()}`, { headers: { Authorization: `Bearer ${billing}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/xml');
    const xml = await res.text();
    expect(xml).toContain('<ENVELOPE>');
    expect(xml).toContain('VCHTYPE="Sales"');
    expect(xml).toContain('Exempt Sales');
    expect(xml).toContain('CGST Output');
    expect(xml).toContain('SGST Output');
  });

  it('escapes ILIKE wildcards and refuses fuzzy duplicate hints for 1–2 character names (S1C2-BUG-03)', async () => {
    const literal = await request('/patients', reception, { name: 'Wild%Patient', gender: 'unknown' }, 'wildcard-literal');
    const searched = (await request('/patients?q=%25', reception)).body as { id: string }[];
    expect(searched.map(p => p.id)).toContain((literal.body as { id: string }).id);
    expect(searched).toHaveLength(1);
    await request('/patients', reception, { name: 'xy', gender: 'unknown' }, 'short-name-a');
    const short = await request('/patients', reception, { name: 'xy', gender: 'unknown' }, 'short-name-b');
    expect((short.body as { duplicate_hint: unknown[] }).duplicate_hint).toEqual([]);
    await request('/patients', reception, { name: 'Hint%Match', gender: 'unknown' }, 'hint-literal');
    const fuzzy = await request('/patients', reception, { name: 'HintXMatch', gender: 'unknown' }, 'hint-other');
    expect((fuzzy.body as { duplicate_hint: unknown[] }).duplicate_hint).toEqual([]);
  });

  it('keeps financial history append-only for the runtime role', async () => {
    await expect(runtime.query('UPDATE invoice_line SET line_total_paise=1')).rejects.toMatchObject({ code: '42501' });
    await expect(runtime.query('DELETE FROM payment_allocation')).rejects.toMatchObject({ code: '42501' });
  });

  it('quarantines a tampered CAPTURED amount without crediting the invoice (S1C3-BUG-01)', async () => {
    const { invoiceId: tamperedInvoice } = await freshFinalizedInvoice('amount-mismatch');
    const order = await request('/payments/orders', billing, { invoice_id: tamperedInvoice }, 'mismatch-order');
    expect(order.status).toBe(201);
    const event = { provider: 'sandbox', provider_event_id: 'evt-amount-mismatch', order_id: (order.body as { provider_order_id: string }).provider_order_id,
      status: 'CAPTURED', amount_paise: 1 };
    expect((await webhook(event)).body.outcome).toBe('AMOUNT_MISMATCH');
    const payment = await admin.query('SELECT status FROM payment WHERE id=$1', [(order.body as { id: string }).id]);
    expect(payment.rows[0].status).toBe('PENDING');
    const invoice = (await request('/invoices', billing)).body as { id: string; paid_paise: number }[];
    expect(invoice.find(i => i.id === tamperedInvoice)).toMatchObject({ paid_paise: 0 });
    const inbox = await admin.query('SELECT outcome FROM webhook_inbox WHERE provider_event_id=$1', ['evt-amount-mismatch']);
    expect(inbox.rows[0].outcome).toBe('AMOUNT_MISMATCH');
  });

  it('allows only one active pending UPI order per invoice (S1C3-BUG-01)', async () => {
    const { invoiceId: orderInvoice } = await freshFinalizedInvoice('single-order');
    const first = await request('/payments/orders', billing, { invoice_id: orderInvoice }, 'single-order-1');
    expect(first.status).toBe(201);
    const second = await request('/payments/orders', billing, { invoice_id: orderInvoice }, 'single-order-2');
    expect(second.status).toBe(409);
    expect((await request('/payments/orders', billing, { invoice_id: orderInvoice }, 'single-order-1')).body.id).toBe((first.body as { id: string }).id);
  });

  it('caps allocation when an invoice is already fully paid (S1C3-BUG-01)', async () => {
    const { invoiceId: cappedInvoice } = await freshFinalizedInvoice('allocation-cap');
    const order = await request('/payments/orders', billing, { invoice_id: cappedInvoice }, 'cap-order');
    expect(order.status).toBe(201);
    await admin.query("UPDATE invoice SET paid_paise=total_paise,status='PAID' WHERE id=$1", [cappedInvoice]);
    const event = { provider: 'sandbox', provider_event_id: 'evt-cap', order_id: (order.body as { provider_order_id: string }).provider_order_id,
      status: 'CAPTURED', amount_paise: (order.body as { amount_paise: number }).amount_paise };
    expect((await webhook(event)).body.outcome).toBe('CAPTURED');
    const allocated = await admin.query('SELECT COALESCE(SUM(amount_paise),0)::int AS total FROM payment_allocation WHERE payment_id=$1', [(order.body as { id: string }).id]);
    expect(allocated.rows[0].total).toBe(0);
  });

  it('fails closed without a configured webhook secret outside test/sandbox and accepts the previous secret during rotation (S1C3-BUG-02)', async () => {
    const originalSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    const originalPrevious = process.env.PAYMENT_WEBHOOK_PREVIOUS_SECRET;
    const originalNodeEnv = process.env.NODE_ENV;
    const originalSandbox = process.env.ALLOW_SANDBOX_ADAPTERS;
    const event = { provider: 'sandbox', provider_event_id: 'evt-secret-gate', order_id: 'missing-order', status: 'CAPTURED', amount_paise: 1 };
    try {
      delete process.env.PAYMENT_WEBHOOK_SECRET;
      delete process.env.PAYMENT_WEBHOOK_PREVIOUS_SECRET;
      delete process.env.ALLOW_SANDBOX_ADAPTERS;
      process.env.NODE_ENV = 'production';
      expect((await webhookWithSecret(event, 'local-sandbox-webhook-secret')).status).toBe(401);
      process.env.PAYMENT_WEBHOOK_SECRET = 'rotated-new';
      process.env.PAYMENT_WEBHOOK_PREVIOUS_SECRET = 'rotated-old';
      expect((await webhookWithSecret({ ...event, provider_event_id: 'evt-rotated-old' }, 'rotated-old')).status).not.toBe(401);
    } finally {
      if (originalSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET; else process.env.PAYMENT_WEBHOOK_SECRET = originalSecret;
      if (originalPrevious === undefined) delete process.env.PAYMENT_WEBHOOK_PREVIOUS_SECRET; else process.env.PAYMENT_WEBHOOK_PREVIOUS_SECRET = originalPrevious;
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = originalNodeEnv;
      if (originalSandbox === undefined) delete process.env.ALLOW_SANDBOX_ADAPTERS; else process.env.ALLOW_SANDBOX_ADAPTERS = originalSandbox;
    }
  });

  it('excludes VOIDED invoices and exports prior-day captures as Receipt vouchers (S1C3-BUG-03)', async () => {
    const voided = await freshFinalizedInvoice('voided-tally', [{ code: 'COSMETIC_18', quantity: 7 }]);
    await request('/payments/cash', billing, { invoice_id: voided.invoiceId, amount_paise: 826000 }, 'voided-cash');
    await admin.query("UPDATE invoice SET status='VOIDED' WHERE id=$1", [voided.invoiceId]);
    const todayXml = await (await fetch(`${origin}/exports/tally?date=${todayIst()}`, { headers: { Authorization: `Bearer ${billing}` } })).text();
    expect(todayXml).not.toContain('7000.00');

    const prior = await freshFinalizedInvoice('prior-day-receipt', [{ code: 'COSMETIC_18', quantity: 3 }]);
    const order = await request('/payments/orders', billing, { invoice_id: prior.invoiceId }, 'prior-order');
    await webhook({ provider: 'sandbox', provider_event_id: 'evt-prior-day', order_id: (order.body as { provider_order_id: string }).provider_order_id,
      status: 'CAPTURED', amount_paise: (order.body as { amount_paise: number }).amount_paise });
    await admin.query('UPDATE payment SET captured_at=now()+interval \'1 day\' WHERE id=$1', [(order.body as { id: string }).id]);
    const nextXml = await (await fetch(`${origin}/exports/tally?date=${istDate(1)}`, { headers: { Authorization: `Bearer ${billing}` } })).text();
    expect(nextXml).toContain('VCHTYPE="Receipt"');
    expect(nextXml).toContain(prior.invoiceNo);
  });
});
