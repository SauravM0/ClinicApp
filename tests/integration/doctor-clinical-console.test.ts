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

describe('Module 3: Doctor Portal, ICD-10 Diagnoses, Timeline & FHIR R4 Bundle', () => {
  it('captures vitals, ICD-10 diagnoses, e-Rx, timeline, and FHIR R4 bundle', async () => {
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

    const doctors = (await call('GET', '/doctors', reception)).body as { id: string; display_name: string }[];
    const docAlpha = doctors.find(d => d.display_name === 'Dr. Synthetic Alpha')!.id;

    const reg = await call('POST', '/patients', reception, {
      name: 'Clinical Timeline Patient',
      dob: '1988-08-20',
      gender: 'male',
    }, randomUUID());
    expect(reg.status).toBe(201);
    const patientId = reg.body.id as string;

    const visit = await call('POST', '/visits/check-in', reception, {
      patient_id: patientId,
      assigned_doctor_id: docAlpha,
    }, randomUUID());
    expect(visit.status).toBe(201);
    const visitId = visit.body.id as string;

    const started = await call('POST', `/visits/${visitId}/transitions`, doctor, {
      expected_version: 1,
      target_state: 'IN_CONSULT',
    }, randomUUID());
    expect(started.status).toBe(201);

    const draft = await call('PUT', `/visits/${visitId}/draft`, doctor, {
      expected_version: 0,
      complaints: [{ text: 'High fever', duration_text: '3 days' }],
      observations: [{ code: 'TEMP', value: '101.4', unit: 'F' }],
      allergy_status: 'NONE_REPORTED',
      allergies: [],
      diagnoses: [{ code: 'R50.9', display: 'Fever, unspecified', certainty: 'CONFIRMED' }],
      assessment: 'Acute febrile illness',
      medications: [{
        display_name: 'Synthetic Paracetamol',
        dose: '500 mg',
        route: 'PO',
        frequency: 'TDS',
        duration: '5 days',
        instructions: 'After food',
      }],
      language: 'en',
    }, randomUUID());
    expect(draft.status).toBe(200);

    const signed = await call('POST', `/clinical-documents/${draft.body.document_id}/sign`, doctor, {
      expected_version: draft.body.version,
      reviewed_content_hash: draft.body.content_hash,
    }, randomUUID());
    expect(signed.status).toBe(201);

    // Reception cannot read clinical timeline.
    expect((await call('GET', `/patients/${patientId}/timeline`, reception)).status).toBe(403);

    // Doctor reads longitudinal timeline.
    const timeline = await call('GET', `/patients/${patientId}/timeline`, doctor);
    expect(timeline.status).toBe(200);
    expect(timeline.body.visits).toHaveLength(1);
    expect(timeline.body.visits[0].clinical.diagnoses[0].code).toBe('R50.9');

    // Doctor inspects FHIR R4 Bundle with Encounter, Observation, Condition (ICD-10), and MedicationRequest.
    const fhir = await call('GET', `/visits/${visitId}/fhir`, doctor);
    expect(fhir.status).toBe(200);
    expect(fhir.body.resourceType).toBe('Bundle');
    const types = (fhir.body.entry as { resource: { resourceType: string } }[]).map(e => e.resource.resourceType);
    expect(types).toEqual(expect.arrayContaining(['Patient', 'Practitioner', 'Encounter', 'Observation', 'Condition', 'MedicationRequest']));
  });
});
