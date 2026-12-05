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

describe('Module 7: Patient Portal Appointments, Prescriptions, Lab Reports & Consents', () => {
  it('authenticates via OTP, rotates patient session, and serves appointments, signed Rx PDFs, verified Lab PDFs & consents', async () => {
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
    const lab = (await call('POST', '/auth/login', undefined, {
      email: 'lab@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;

    const doctors = (await call('GET', '/doctors', reception)).body as { id: string; display_name: string }[];
    const docAlpha = doctors.find(d => d.display_name === 'Dr. Synthetic Alpha')!.id;

    const phone = `+9199${String(Date.now()).slice(-8)}`;
    const reg = await call('POST', '/patients', reception, {
      name: 'Portal Journey Patient',
      dob: '1994-04-12',
      gender: 'female',
      phone,
    }, randomUUID());
    const patientId = reg.body.id as string;
    const uhid = reg.body.uhid as string;

    const otherReg = await call('POST', '/patients', reception, {
      name: 'Other Private Patient',
      phone: `+9198${String(Date.now()).slice(-8)}`,
    }, randomUUID());

    // Book an appointment for patient.
    await call('POST', '/appointments', reception, {
      patientId,
      doctorId: docAlpha,
      startsAt: '2029-06-15T10:00:00Z',
      endsAt: '2029-06-15T10:30:00Z',
    }, randomUUID());

    // Check-in, draft & sign Rx, and create + verify a Lab order.
    const visit = await call('POST', '/visits/check-in', reception, { patient_id: patientId, assigned_doctor_id: docAlpha }, randomUUID());
    const visitId = visit.body.id as string;
    await call('POST', `/visits/${visitId}/transitions`, doctor, { expected_version: 1, target_state: 'IN_CONSULT' }, randomUUID());
    const draft = await call('PUT', `/visits/${visitId}/draft`, doctor, {
      expected_version: 0,
      complaints: [{ text: 'Headache' }],
      observations: [{ code: 'BP', value: '120/80', unit: 'mmHg' }],
      allergy_status: 'NONE_REPORTED',
      allergies: [],
      assessment: 'Tension headache',
      medications: [{ display_name: 'Synthetic Paracetamol', dose: '500mg', route: 'PO', frequency: 'SOS', duration: '3 days' }],
      language: 'en',
    }, randomUUID());
    const docId = draft.body.document_id as string;

    const ord = await call('POST', '/lab/orders', doctor, { patient_id: patientId, visit_id: visitId, test_code: 'GLU-FASTING' }, randomUUID());
    const orderId = ord.body.id as string;
    await call('POST', `/lab/orders/${orderId}/sample`, lab, { sample_barcode: `PT-${randomUUID().slice(0, 6)}` }, randomUUID());
    await call('POST', `/lab/orders/${orderId}/process`, lab, {}, randomUUID());
    await call('POST', `/lab/orders/${orderId}/result`, lab, { result_value: 92, unit: 'mg/dL' }, randomUUID());

    // Patient logs in via OTP.
    const otpReq = await call('POST', '/patient/auth/otp/request', undefined, { phone, uhid });
    expect(otpReq.status).toBe(201);
    const verified = await call('POST', '/patient/auth/otp/verify', undefined, {
      challenge_id: otpReq.body.id,
      otp: otpReq.body.dev_otp,
    });
    expect(verified.status).toBe(201);
    let patientToken = verified.body.token as string;

    // Refresh patient session rotates token.
    const refreshed = await call('POST', '/patient/auth/refresh', patientToken, {});
    expect(refreshed.status).toBe(201);
    expect((await call('GET', '/patient/profiles', patientToken)).status).toBe(401);
    patientToken = refreshed.body.token as string;

    // Before signing Rx & verifying Lab, neither should appear in portal.
    expect((await call('GET', '/patient/prescriptions', patientToken)).body).toEqual([]);
    expect((await call('GET', '/patient/lab-reports', patientToken)).body).toEqual([]);
    expect((await call('GET', `/patient/prescriptions/${docId}/versions/1/download`, patientToken)).status).toBe(404);
    expect((await call('GET', `/patient/lab-reports/${orderId}/download`, patientToken)).status).toBe(404);

    // Doctor signs Rx and verifies Lab result.
    const signed = await call('POST', `/clinical-documents/${docId}/sign`, doctor, {
      expected_version: draft.body.version,
      reviewed_content_hash: draft.body.content_hash,
    }, randomUUID());
    await call('POST', `/lab/orders/${orderId}/verify`, doctor, {}, randomUUID());

    // Now appointments, signed Rx PDF, and verified Lab PDF are available!
    const appts = await call('GET', '/patient/appointments', patientToken);
    expect(appts.status).toBe(200);
    expect(appts.body).toHaveLength(1);

    const rxs = await call('GET', '/patient/prescriptions', patientToken);
    expect(rxs.status).toBe(200);
    expect(rxs.body).toHaveLength(1);
    const rxPdf = await call('GET', `/patient/prescriptions/${docId}/versions/${signed.body.version}/download`, patientToken);
    expect(rxPdf.status).toBe(200);
    expect((rxPdf as { bytes: Buffer }).bytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const labs = await call('GET', '/patient/lab-reports', patientToken);
    expect(labs.status).toBe(200);
    expect(labs.body[0].range_flag).toBe('NORMAL');
    const labPdf = await call('GET', `/patient/lab-reports/${orderId}/download`, patientToken);
    expect(labPdf.status).toBe(200);
    expect((labPdf as { bytes: Buffer }).bytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // Patient cannot switch to unrelated patient.
    expect((await call('POST', '/patient/context', patientToken, { patient_id: otherReg.body.id })).status).toBe(403);

    // Patient manages consent preferences directly.
    const optIn = await call('POST', '/patient/consents', patientToken, {
      purpose: 'RX_DELIVERY',
      channel: 'WHATSAPP',
      language: 'hi',
      active: true,
    });
    expect(optIn.status).toBe(201);
    expect(optIn.body.active).toBe(true);

    const optOut = await call('POST', '/patient/consents', patientToken, {
      purpose: 'RX_DELIVERY',
      channel: 'WHATSAPP',
      language: 'hi',
      active: false,
    });
    expect(optOut.status).toBe(201);
    expect(optOut.body.active).toBe(false);

    const consents = await call('GET', '/patient/consents', patientToken);
    expect(consents.status).toBe(200);
    expect(consents.body.length).toBeGreaterThanOrEqual(2);
  });
});
