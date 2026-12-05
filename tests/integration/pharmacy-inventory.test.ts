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
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeAll(async () => {
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
});

afterAll(async () => {
  await app?.close();
});

describe('Module 5: Pharmacy GRN, FEFO, Partial Dispense & GST Billing', () => {
  it('adds SKU, receives GRN batches, reads signed e-Rx, dispenses FEFO + partial, and logs ledger', async () => {
    const reception = (await call('POST', '/auth/login', undefined, {
      email: 'reception@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;
    const doctor = (await call('POST', '/auth/login', undefined, {
      email: 'doctor@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;
    const pharmacist = (await call('POST', '/auth/login', undefined, {
      email: 'pharmacist@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;

    const doctors = (await call('GET', '/doctors', reception)).body as { id: string; display_name: string }[];
    const docAlpha = doctors.find(d => d.display_name === 'Dr. Synthetic Alpha')!.id;

    // 1. Add a new SKU and receive two batches with different expiry dates.
    const skuCode = `SYN-AMOX-${Date.now()}`;
    const createdItem = await call('POST', '/pharmacy/items', pharmacist, {
      sku: skuCode,
      generic_name: 'Amoxicillin',
      brand_name: 'Synthetic Amox 500',
      hsn_code: '3004',
      tax_rule_code: 'MED_RETAIL_5',
      schedule_class: 'H',
      reorder_level: 5,
    }, randomUUID());
    expect(createdItem.status).toBe(201);

    // Expired stock receipt must fail 422.
    expect((await call('POST', '/pharmacy/batches', pharmacist, {
      sku: skuCode,
      batch_no: 'EXP-01',
      expiry_date: '2020-01-01',
      mrp_paise: 2000,
      purchase_paise: 1200,
      quantity: 5,
    }, randomUUID())).status).toBe(422);

    const earlyBatch = await call('POST', '/pharmacy/batches', pharmacist, {
      sku: skuCode,
      batch_no: 'B-EARLY',
      expiry_date: '2027-06-30',
      mrp_paise: 2000,
      purchase_paise: 1200,
      quantity: 3,
    }, randomUUID());
    expect(earlyBatch.status).toBe(201);

    const lateBatch = await call('POST', '/pharmacy/batches', pharmacist, {
      sku: skuCode,
      batch_no: 'B-LATE',
      expiry_date: '2029-06-30',
      mrp_paise: 2000,
      purchase_paise: 1200,
      quantity: 4,
    }, randomUUID());
    expect(lateBatch.status).toBe(201);

    // 2. Register patient, consult, and sign e-Rx.
    const reg = await call('POST', '/patients', reception, { name: 'Pharmacy Flow Patient' }, randomUUID());
    const patientId = reg.body.id as string;
    const visit = await call('POST', '/visits/check-in', reception, { patient_id: patientId, assigned_doctor_id: docAlpha }, randomUUID());
    const visitId = visit.body.id as string;
    await call('POST', `/visits/${visitId}/transitions`, doctor, { expected_version: 1, target_state: 'IN_CONSULT' }, randomUUID());
    const draft = await call('PUT', `/visits/${visitId}/draft`, doctor, {
      expected_version: 0,
      complaints: [{ text: 'Throat pain' }],
      observations: [],
      allergy_status: 'NONE_REPORTED',
      allergies: [],
      assessment: 'Pharyngitis',
      medications: [{ display_name: 'Synthetic Amox 500', dose: '500mg', route: 'PO', frequency: 'TDS', duration: '5 days' }],
      language: 'en',
    }, randomUUID());

    // Unsigned draft must NOT appear in pharmacy prescriptions endpoint.
    const unsignedRx = await call('GET', `/pharmacy/prescriptions?visit_id=${visitId}`, pharmacist);
    expect(unsignedRx.status).toBe(200);
    expect(unsignedRx.body.signed).toBe(false);
    expect(unsignedRx.body.medications).toEqual([]);

    await call('POST', `/clinical-documents/${draft.body.document_id}/sign`, doctor, {
      expected_version: draft.body.version,
      reviewed_content_hash: draft.body.content_hash,
    }, randomUUID());

    const signedRx = await call('GET', `/pharmacy/prescriptions?visit_id=${visitId}`, pharmacist);
    expect(signedRx.body.signed).toBe(true);
    expect(signedRx.body.medications).toHaveLength(1);

    // 3. Strict dispense of 10 when only 7 available fails 422.
    expect((await call('POST', '/pharmacy/dispense', pharmacist, {
      patient_id: patientId,
      visit_id: visitId,
      patient_address: '101 Clinic Lane',
      items: [{ sku: skuCode, quantity: 10 }],
    }, randomUUID())).status).toBe(422);

    // 4. Partial dispense picks B-EARLY (3) then B-LATE (4) = 7 total with 5% GST.
    const partial = await call('POST', '/pharmacy/dispense', pharmacist, {
      patient_id: patientId,
      visit_id: visitId,
      patient_address: '101 Clinic Lane',
      allow_partial: true,
      items: [{ sku: skuCode, quantity: 10 }],
    }, randomUUID());
    expect(partial.status).toBe(201);
    expect(partial.body.dispense_status).toBe('PARTIAL');
    expect(partial.body.partial_items[0]).toEqual({
      sku: skuCode,
      requested_quantity: 10,
      dispensed_quantity: 7,
      remaining_quantity: 3,
    });
    expect(partial.body.picks).toEqual([
      { sku: skuCode, batchId: earlyBatch.body.id, quantity: 3 },
      { sku: skuCode, batchId: lateBatch.body.id, quantity: 4 },
    ]);
    // 7 * 2000 = 14000 subtotal, 5% GST = 700, total = 14700 paise.
    expect(partial.body.subtotal_paise).toBe(14000);
    expect(partial.body.tax_paise).toBe(700);
    expect(partial.body.total_paise).toBe(14700);

    // 5. Stock depleted: subsequent dispense fails 422 and ledger shows RECEIPT + DISPENSE entries.
    expect((await call('POST', '/pharmacy/dispense', pharmacist, {
      patient_id: patientId,
      visit_id: visitId,
      patient_address: '101 Clinic Lane',
      allow_partial: true,
      items: [{ sku: skuCode, quantity: 1 }],
    }, randomUUID())).status).toBe(422);

    const ledger = await call('GET', `/pharmacy/ledger?sku=${skuCode}`, pharmacist);
    expect(ledger.status).toBe(200);
    expect((ledger.body as { reason: string }[]).map(l => l.reason)).toEqual(expect.arrayContaining(['RECEIPT', 'DISPENSE']));
  });
});
