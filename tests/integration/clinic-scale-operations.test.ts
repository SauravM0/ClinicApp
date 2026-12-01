import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFile } from 'node:process';
import { randomUUID } from 'node:crypto';
import { Pool } from '../../src/node_modules/pg';
import { createApp } from '../../src/apps/api/app';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();
const adminUrl = new URL(process.env.DATABASE_ADMIN_URL!);
adminUrl.pathname = '/clinic_test';
const admin = new Pool({ connectionString: adminUrl.toString() });
let app: Awaited<ReturnType<typeof createApp>>;
let origin: string;
let reception: string;
let pharmacist: string;
async function call(path: string, token?: string, method = 'GET', body?: unknown, idempotencyKey?: string) {
  const response = await fetch(origin + path, { method, headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json(), headers: response.headers };
}
async function login(email: string) {
  const result = await call('/auth/login', undefined, 'POST', { email, password: process.env.DEMO_PASSWORD, branchCode: 'A1' });
  expect(result.status).toBe(201);
  return result.body.token as string;
}

beforeAll(async () => {
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  reception = await login('reception@alpha.test');
  pharmacist = await login('pharmacist@alpha.test');
  const rows = Array.from({ length: 105 }, (_, index) => [randomUUID(), `SCALE-${randomUUID()}`, `ClinicScalePagination ${index}`]);
  for (const row of rows) await admin.query('INSERT INTO patient(id,tenant_id,uhid,name) VALUES($1,$2,$3,$4)', [row[0], '10000000-0000-4000-8000-000000000001', row[1], row[2]]);
});
afterAll(async () => { await app?.close(); await admin.end(); });

describe('clinic-scale API contracts', () => {
  it('returns bounded patient pages with total and offset metadata without losing older patients', async () => {
    const first = await call('/patients?q=ClinicScalePagination&limit=40&offset=0', reception);
    const second = await call('/patients?q=ClinicScalePagination&limit=40&offset=40', reception);
    expect(first.status).toBe(200);
    expect(first.body).toHaveLength(40);
    expect(second.body).toHaveLength(40);
    expect(first.headers.get('x-total-count')).toBe('105');
    expect(second.headers.get('x-offset')).toBe('40');
    expect(first.body.map((row: { id: string }) => row.id).filter((id: string) => second.body.some((row: { id: string }) => row.id === id))).toHaveLength(0);
  });

  it('receives pharmacy stock with an auditable ledger entry and supports idempotent retry', async () => {
    const batchNo = `SCALE-${Date.now()}`;
    const body = { sku: 'SYN-PARA', batch_no: batchNo, expiry_date: '2029-12-31', mrp_paise: 10000, purchase_paise: 6000, quantity: 30 };
    expect((await call('/pharmacy/batches',reception,'POST',body,'clinic-scale-reception-forbidden')).status).toBe(403);
    const received = await call('/pharmacy/batches', pharmacist, 'POST', body, 'clinic-scale-receipt-1');
    expect(received.status).toBe(201);
    expect(received.body.qty_on_hand).toBe(30);
    const replay = await call('/pharmacy/batches', pharmacist, 'POST', body, 'clinic-scale-receipt-1');
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(received.body.id);
    const result = await admin.query(`SELECT b.qty_on_hand,l.delta_qty,l.reason FROM pharmacy_batch b
      JOIN stock_ledger l ON l.tenant_id=b.tenant_id AND l.batch_id=b.id WHERE b.batch_no=$1`, [batchNo]);
    expect(result.rows).toEqual([{ qty_on_hand: 30, delta_qty: 30, reason: 'RECEIPT' }]);
  });

  it('serializes concurrent receipts for the same physical batch', async () => {
    const batchNo=`SCALE-CONCURRENT-${Date.now()}`;
    const body={sku:'SYN-PARA',batch_no:batchNo,expiry_date:'2029-12-31',mrp_paise:10000,purchase_paise:6000,quantity:11};
    const results=await Promise.all([
      call('/pharmacy/batches',pharmacist,'POST',body,'clinic-scale-concurrent-1'),
      call('/pharmacy/batches',pharmacist,'POST',body,'clinic-scale-concurrent-2'),
    ]);
    expect(results.map(result=>result.status)).toEqual([201,201]);
    expect(results[0].body.id).toBe(results[1].body.id);
    const ledger=await admin.query(`SELECT b.qty_on_hand,count(l.id)::int AS receipts FROM pharmacy_batch b
      JOIN stock_ledger l ON l.tenant_id=b.tenant_id AND l.batch_id=b.id WHERE b.batch_no=$1 GROUP BY b.id`,[batchNo]);
    expect(ledger.rows).toEqual([{qty_on_hand:22,receipts:2}]);
  });

  it('exposes the signed doctor registration number and clinic summary totals', async () => {
    const doctors=await call('/doctors',reception);
    expect(doctors.body.find((doctor:{display_name:string})=>doctor.display_name==='Dr. Synthetic Alpha').reg_no).toBe('SYN-ALPHA-0001');
    const overview=await call('/analytics/overview',reception);
    expect(overview.status).toBe(200);
    expect(overview.body.patients).toBeGreaterThanOrEqual(105);
    expect(Number.isSafeInteger(overview.body.billed_paise)).toBe(true);
    expect(Number.isSafeInteger(overview.body.collected_paise)).toBe(true);
  });

  it('rejects expired stock receipts and malformed page bounds', async () => {
    const expired = await call('/pharmacy/batches', pharmacist, 'POST', {
      sku: 'SYN-PARA', batch_no: `EXPIRED-${Date.now()}`, expiry_date: '2020-01-01', mrp_paise: 10000, purchase_paise: 6000, quantity: 2,
    }, 'clinic-scale-expired-receipt');
    expect(expired.status).toBe(422);
    expect((await call('/patients?limit=9999', reception)).status).toBe(400);
  });
});
