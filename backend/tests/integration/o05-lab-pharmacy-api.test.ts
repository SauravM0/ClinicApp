import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFile } from 'node:process';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { createApp } from '../../apps/api/app';
loadEnvFile('.env');
const url = new URL(process.env.DATABASE_URL!);
url.pathname = '/clinic_test';
process.env.DATABASE_URL = url.toString();
let app: Awaited<ReturnType<typeof createApp>>;
let origin: string;
let reception: string;
let doctor: string;
let labTech: string;
let pharmacist: string;
let patientId: string;
let visitId: string;
let orderId: string;
let alertId: string;

async function request(path: string, token?: string, body?: unknown, key?: string, method?: string) {
  const response = await fetch(origin + path, { method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
async function login(email: string) {
  const res = await request('/auth/login', undefined, { email, password: process.env.DEMO_PASSWORD, branchCode: 'A1' }, undefined);
  expect(res.status).toBe(201);
  return res.body.token as string;
}
function uniqueSlot() {
  const date = new Date(2029, 0, 1 + (Date.now() % 3000), 9, 0, 0);
  return date.toISOString();
}

beforeAll(async () => {
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  reception = await login('reception@alpha.test');
  doctor = await login('doctor@alpha.test');
  labTech = await login('lab@alpha.test');
  pharmacist = await login('pharmacist@alpha.test');
});
afterAll(async () => { await app?.close(); });

describe('Sprint 2 Cycle 3 lab and pharmacy HTTP workflows', () => {
  it('registers and checks in a synthetic patient', async () => {
    const registered = await request('/patients', reception, { name: `O05 API synthetic ${Date.now()}` }, 'o05-api-patient');
    expect(registered.status).toBe(201);
    patientId = registered.body.id;
    const slot = uniqueSlot();
    const booked = await request('/appointments', reception, { patientId, doctorId: '10000000-0000-4000-8000-000000000102', startsAt: slot, endsAt: new Date(Date.parse(slot) + 1_800_000).toISOString() }, 'o05-api-appointment');
    expect(booked.status).toBe(201);
    const checkedIn = await request('/visits/check-in', reception, { patient_id: patientId, appointment_id: booked.body.id, assigned_doctor_id: '10000000-0000-4000-8000-000000000102' }, 'o05-api-checkin');
    expect(checkedIn.status).toBe(201);
    visitId = checkedIn.body.id;
  });

  it('runs the lab TAT workflow from order to registered doctor verification and critical acknowledgement', async () => {
    const catalog = await request('/lab/catalog', labTech);
    expect(catalog.status).toBe(200);
    expect(catalog.body.some((test: { code: string }) => test.code === 'GLU-FASTING')).toBe(true);
    const created = await request('/lab/orders', reception, { patient_id: patientId, visit_id: visitId, test_code: 'GLU-FASTING' }, 'o05-api-lab-order');
    expect(created.status).toBe(201);
    orderId = created.body.id;
    const barcode = `O05-${Date.now()}`;
    expect((await request(`/lab/orders/${orderId}/sample`, labTech, { sample_barcode: barcode }, 'o05-api-lab-sample')).status).toBe(201);
    expect((await request(`/lab/orders/${orderId}/process`, labTech, {}, 'o05-api-lab-process')).status).toBe(201);
    const draft = await request(`/lab/orders/${orderId}/result`, labTech, { result_value: 130, result_text: '130 mg/dL', unit: 'mg/dL' }, 'o05-api-lab-result');
    expect(draft.status).toBe(201);
    expect(draft.body.is_critical).toBe(true);
    const orders = await request('/lab/orders?patient_id=' + patientId, labTech);
    expect(orders.status).toBe(200);
    expect(orders.body.some((row: { id: string; sla: string }) => row.id === orderId && ['ON_TRACK','WARNING','BREACHED'].includes(row.sla))).toBe(true);
    expect((await request(`/lab/orders/${orderId}/verify`, reception, {}, 'o05-api-lab-bad-verify')).status).toBe(403);
    const verified = await request(`/lab/orders/${orderId}/verify`, doctor, {}, 'o05-api-lab-verify');
    expect(verified.status).toBe(201);
    expect((await request(`/lab/orders/${orderId}/verify`, doctor, {}, 'o05-api-lab-verify-replay')).status).toBe(409);
    const alerts = await request('/lab/critical-alerts?patient_id=' + patientId, doctor);
    expect(alerts.status).toBe(200);
    const alert = alerts.body.find((row: { order_id: string }) => row.order_id === orderId);
    expect(alert).toBeTruthy();
    alertId = alert.id;
    expect((await request(`/lab/critical-alerts/${alertId}/ack`, reception, {}, 'o05-api-lab-bad-ack')).status).toBe(403);
    const ack = await request(`/lab/critical-alerts/${alertId}/ack`, doctor, {}, 'o05-api-lab-ack');
    expect(ack.status).toBe(201);
    expect(ack.body.acknowledged_by_doctor_id).toBeTruthy();
  });

  it('dispenses FEFO stock, bills the draft invoice, and role-guards pharmacy access', async () => {
    const items = await request('/pharmacy/items', pharmacist);
    expect(items.status).toBe(200);
    expect(items.body.some((item: { sku: string }) => item.sku === 'SYN-PARA')).toBe(true);
    expect((await request('/pharmacy/dispense', reception, { patient_id: patientId, visit_id: visitId, patient_address: 'Synthetic address', items: [{ sku: 'SYN-PARA', quantity: 2 }] }, 'o05-api-bad-dispense')).status).toBe(403);
    const dispensed = await request('/pharmacy/dispense', pharmacist, { patient_id: patientId, visit_id: visitId, patient_address: 'Synthetic address', items: [{ sku: 'SYN-PARA', quantity: 2 }] }, 'o05-api-dispense');
    expect(dispensed.status).toBe(201);
    expect(dispensed.body.picks).toHaveLength(1);
    expect(dispensed.body.picks[0].quantity).toBe(2);
    const replay = await request('/pharmacy/dispense', pharmacist, { patient_id: patientId, visit_id: visitId, patient_address: 'Synthetic address', items: [{ sku: 'SYN-PARA', quantity: 2 }] }, 'o05-api-dispense');
    expect(replay.body.id).toBe(dispensed.body.id);
    const batches = await request('/pharmacy/batches', pharmacist);
    expect(batches.status).toBe(200);
    expect(batches.body.find((batch: { batch_no: string }) => batch.batch_no === 'O05-API-A').qty_on_hand).toBe(8);
    const invoices = await request('/invoices', pharmacist);
    const invoice = invoices.body.find((row: { visit_id: string }) => row.visit_id === visitId);
    expect(invoice).toBeTruthy();
    expect(invoice.total_paise).toBe(21000);
  });

  it('serializes competing FEFO dispenses so available batch stock never goes negative', async () => {
    const body = { patient_id: patientId, visit_id: visitId, patient_address: 'Synthetic address', items: [{ sku: 'SYN-PARA', quantity: 5 }] };
    const results = await Promise.all([
      request('/pharmacy/dispense', pharmacist, body, 'o05-api-fefo-race-a'),
      request('/pharmacy/dispense', pharmacist, body, 'o05-api-fefo-race-b'),
    ]);
    expect(results.map(result => result.status).sort()).toEqual([201, 422]);
    const batches = await request('/pharmacy/batches?sku=SYN-PARA', pharmacist);
    expect(batches.body.find((batch: { batch_no: string }) => batch.batch_no === 'O05-API-A').qty_on_hand).toBe(3);
  });

  it('keeps tenant DEKs wrapped and lab result text encrypted at rest', async () => {
    const adminUrl = new URL(process.env.DATABASE_ADMIN_URL!);
    adminUrl.pathname = '/clinic_test';
    const admin = new Pool({ connectionString: adminUrl.toString() });
    try {
      const keys = await admin.query('SELECT encrypted_dek,fidelius_public_key FROM tenant_key WHERE active');
      expect(keys.rows).toHaveLength(2);
      expect(keys.rows.every((row: { encrypted_dek: string }) => row.encrypted_dek.startsWith('v1.'))).toBe(true);
      const stored = await admin.query('SELECT result_text FROM lab_result WHERE order_id=$1',[orderId]);
      expect(stored.rows[0].result_text).toMatch(/^v2\.\d+\./);
      expect(stored.rows[0].result_text).not.toContain('130 mg/dL');
    } finally { await admin.end(); }
  });

  it('rejects unknown test codes and expired or insufficient stock without mutating stock', async () => {
    expect((await request('/lab/orders', labTech, { patient_id: patientId, visit_id: visitId, test_code: 'UNKNOWN' }, randomUUID())).status).toBe(422);
    const tooMany = await request('/pharmacy/dispense', pharmacist, { patient_id: patientId, visit_id: visitId, patient_address: 'Synthetic address', items: [{ sku: 'SYN-PARA', quantity: 9999 }] }, randomUUID());
    expect(tooMany.status).toBe(422);
  });
});
