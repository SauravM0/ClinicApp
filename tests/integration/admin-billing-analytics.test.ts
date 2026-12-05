import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFile } from 'node:process';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../src/apps/api/app';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();

let app: Awaited<ReturnType<typeof createApp>>;
let origin: string;

async function call(method: string, path: string, token?: string, body?: unknown, key?: string) {
  const res = await fetch(origin + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const ct = res.headers.get('content-type') ?? '';
  if (ct.includes('application/pdf') || ct.includes('application/xml')) {
    return { status: res.status, ct, bytes: Buffer.from(await res.arrayBuffer()) };
  }
  const text = await res.text();
  return { status: res.status, ct, body: text ? JSON.parse(text) : null };
}

beforeAll(async () => {
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
});

afterAll(async () => {
  await app?.close();
});

describe('Module 6: Admin Doctor Onboarding, Clinic Config, GST Invoice PDF & Analytics', () => {
  it('onboards doctor with reg_no, saves clinic GST/UPI config, exports invoice PDF + Tally XML, and computes analytics', async () => {
    const admin = (await call('POST', '/auth/login', undefined, {
      email: 'admin@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;
    const reception = (await call('POST', '/auth/login', undefined, {
      email: 'reception@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;
    const billing = (await call('POST', '/auth/login', undefined, {
      email: 'billing@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;

    // 1. Non-admin cannot onboard doctor or update clinic config.
    expect((await call('POST', '/admin/doctors', reception, {
      email: `doc-unauth-${Date.now()}@alpha.test`,
      display_name: 'Dr. Blocked',
      password: 'Password123!',
      reg_no: 'MMC-9999',
    }, randomUUID())).status).toBe(403);

    // 2. Admin onboards a doctor with reg_no and confirms login + /doctors exposure.
    const docEmail = `dr.onboard-${Date.now()}@alpha.test`;
    const onboarded = await call('POST', '/admin/doctors', admin, {
      email: docEmail,
      display_name: 'Dr. Onboarded Alpha',
      password: 'SyntheticDocPassword1!',
      reg_no: 'MMC-2026-7788',
    }, randomUUID());
    expect(onboarded.status).toBe(201);
    expect(onboarded.body.reg_no).toBe('MMC-2026-7788');

    const docs = (await call('GET', '/doctors', reception)).body as { id: string; reg_no: string }[];
    expect(docs.some(d => d.id === onboarded.body.id && d.reg_no === 'MMC-2026-7788')).toBe(true);

    const docLogin = await call('POST', '/auth/login', undefined, {
      email: docEmail,
      password: 'SyntheticDocPassword1!',
      branchCode: 'A1',
    });
    expect(docLogin.status).toBe(201);

    // 3. Admin saves clinic config (GSTIN + custom UPI VPA).
    const cfg = await call('PUT', '/admin/clinic-config', admin, {
      legal_name: 'Alpha Healthcare Pvt Ltd',
      gstin: '27AAACA1234A1Z5',
      address: 'MG Road, Pune',
      phone: '+912026001122',
      upi_vpa: 'alpha.clinic@upi',
      invoice_footer: 'Jurisdiction: Pune',
      default_slot_minutes: 20,
    }, randomUUID());
    expect(cfg.status).toBe(200);

    // 4. Create mixed GST OPD invoice, finalize, download PDF, pay partial cash + UPI QR using configured VPA.
    const reg = await call('POST', '/patients', reception, { name: 'Billing GST Patient' }, randomUUID());
    const patientId = reg.body.id as string;
    const visit = await call('POST', '/visits/check-in', reception, {
      patient_id: patientId,
      assigned_doctor_id: onboarded.body.id,
    }, randomUUID());

    const inv = await call('POST', '/invoices', billing, {
      visit_id: visit.body.id,
      lines: [
        { code: 'CONS_OPD', quantity: 1 },
        { code: 'MED_RETAIL_5', quantity: 2 },
      ],
    }, randomUUID());
    expect(inv.status).toBe(201);
    const invoiceId = inv.body.id as string;

    const finalized = await call('POST', `/invoices/${invoiceId}/finalize`, billing, { expected_version: 1 }, randomUUID());
    expect(finalized.status).toBe(201);

    const detail = await call('GET', `/invoices/${invoiceId}`, billing);
    expect(detail.status).toBe(200);
    expect(detail.body.lines).toHaveLength(2);

    const pdf = await call('GET', `/invoices/${invoiceId}/pdf`, billing);
    expect(pdf.status).toBe(200);
    expect(pdf.ct).toContain('application/pdf');
    expect((pdf as { bytes: Buffer }).bytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    await call('POST', '/payments/cash', billing, { invoice_id: invoiceId, amount_paise: 10000 }, randomUUID());
    const upi = await call('POST', '/payments/orders', billing, { invoice_id: invoiceId }, randomUUID());
    expect(upi.status).toBe(201);
    expect(upi.body.upi_uri).toContain('pa=alpha.clinic%40upi');

    // 5. Tally XML export & analytics overview.
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const tally = await call('GET', `/exports/tally?date=${todayIst}`, billing);
    expect(tally.status).toBe(200);
    const xmlStr = (tally as { bytes: Buffer }).bytes.toString('utf8');
    expect(xmlStr).toContain('CGST Output');
    expect(xmlStr).toContain('Exempt Sales');

    const overview = await call('GET', '/analytics/overview', admin);
    expect(overview.status).toBe(200);
    expect(overview.body.billed_paise).toBeGreaterThan(0);
    expect(overview.body.collected_paise).toBeGreaterThanOrEqual(10000);
    expect(overview.body.revenue_by_type.length).toBeGreaterThanOrEqual(1);
    expect(overview.body.payments_by_method.some((m: { method: string }) => m.method === 'CASH')).toBe(true);
  });
});
