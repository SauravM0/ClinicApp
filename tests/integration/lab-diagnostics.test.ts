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
  if (ct.includes('application/pdf')) {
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

describe('Module 4: Lab Diagnostics, Range Flagging & PDF Lab Reports', () => {
  it('flags LOW/NORMAL/HIGH/CRITICAL_HIGH results and enforces preliminary vs verified PDF report access', async () => {
    const reception = (await call('POST', '/auth/login', undefined, {
      email: 'reception@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;
    const lab = (await call('POST', '/auth/login', undefined, {
      email: 'lab@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;
    const doctor = (await call('POST', '/auth/login', undefined, {
      email: 'doctor@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;

    const doctors = (await call('GET', '/doctors', reception)).body as { id: string; display_name: string }[];
    const docAlpha = doctors.find(d => d.display_name === 'Dr. Synthetic Alpha')!.id;

    const reg = await call('POST', '/patients', reception, {
      name: 'Lab Report Patient',
      dob: '1990-01-10',
      gender: 'female',
    }, randomUUID());
    const patientId = reg.body.id as string;

    const visit = await call('POST', '/visits/check-in', reception, {
      patient_id: patientId,
      assigned_doctor_id: docAlpha,
    }, randomUUID());
    const visitId = visit.body.id as string;

    const values = [
      { val: 60, expectedFlag: 'LOW' },
      { val: 85, expectedFlag: 'NORMAL' },
      { val: 110, expectedFlag: 'HIGH' },
      { val: 130, expectedFlag: 'CRITICAL_HIGH' },
    ];

    let lastOrderId = '';
    for (const item of values) {
      const ord = await call('POST', '/lab/orders', doctor, {
        patient_id: patientId,
        visit_id: visitId,
        test_code: 'GLU-FASTING',
      }, randomUUID());
      expect(ord.status).toBe(201);
      lastOrderId = ord.body.id as string;
      await call('POST', `/lab/orders/${lastOrderId}/sample`, lab, { sample_barcode: `BC-${item.val}-${randomUUID().slice(0, 6)}` }, randomUUID());
      await call('POST', `/lab/orders/${lastOrderId}/process`, lab, {}, randomUUID());
      await call('POST', `/lab/orders/${lastOrderId}/result`, lab, { result_value: item.val, unit: 'mg/dL' }, randomUUID());

      const listed = await call('GET', `/lab/orders?patient_id=${patientId}`, lab);
      const found = (listed.body as { id: string; range_flag: string }[]).find(o => o.id === lastOrderId)!;
      expect(found.range_flag).toBe(item.expectedFlag);
    }

    // Reception cannot download preliminary unverified draft lab PDF.
    expect((await call('GET', `/lab/orders/${lastOrderId}/report`, reception)).status).toBe(409);

    // Lab tech CAN preview preliminary draft PDF.
    const draftPdf = await call('GET', `/lab/orders/${lastOrderId}/report`, lab);
    expect(draftPdf.status).toBe(200);
    expect(draftPdf.ct).toContain('application/pdf');
    expect((draftPdf as { bytes: Buffer }).bytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // Doctor verifies the result; now reception can download the verified PDF report.
    expect((await call('POST', `/lab/orders/${lastOrderId}/verify`, doctor, {}, randomUUID())).status).toBe(201);
    const verifiedPdf = await call('GET', `/lab/orders/${lastOrderId}/report`, reception);
    expect(verifiedPdf.status).toBe(200);
    expect((verifiedPdf as { bytes: Buffer }).bytes.length).toBeGreaterThan(5000);
  });
});
