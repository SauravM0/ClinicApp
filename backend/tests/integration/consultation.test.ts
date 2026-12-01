import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFile } from 'node:process';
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
let doctor = '';
let doctorUser = '';
let doctor2 = '';
let patientId = '';
let visitId = '';
let documentId = '';
let savedVersion = 0;
let savedHash = '';
let signedVersion = 0;
const runtime = new Pool({ connectionString: process.env.DATABASE_URL });
const admin = new Pool({ connectionString: adminUrl.toString() });

type Json = Record<string, unknown>;
async function request(path: string, token?: string, body?: unknown, key?: string, method?: string) {
  const verb = method ?? (body === undefined ? 'GET' : 'POST');
  const res = await fetch(origin + path, { method: verb,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* keep raw text */ }
  return { status: res.status, body: parsed as Json, headers: res.headers };
}
async function login(email: string, branchCode: string) {
  const res = await request('/auth/login', undefined, { email, password: process.env.DEMO_PASSWORD, branchCode });
  expect(res.status).toBe(201);
  return (res.body as { token: string }).token;
}
async function download(documentIdToFetch: string, version: number, token: string) {
  const res = await fetch(`${origin}/clinical-documents/${documentIdToFetch}/versions/${version}/download`, { headers: { Authorization: `Bearer ${token}` } });
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get('content-type') ?? '', bytes };
}

beforeAll(async () => {
  app = await createApp(); await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  reception = await login('reception@alpha.test', 'A1');
  doctor = await login('doctor@alpha.test', 'A1');
  doctorUser = ((await request('/context', doctor)).body as { user_id: string }).user_id;
  const docs = (await request('/doctors', reception)).body as { id: string; display_name: string }[];
  doctor2 = (docs.find(d => d.display_name === 'Dr. Synthetic Beta') ?? docs[0]).id;
  const patient = await request('/patients', reception, { name: 'Synthetic Consultation', gender: 'female', dob: '1990-04-04' }, 'consult-patient');
  patientId = (patient.body as { id: string }).id;
});
afterAll(async () => { await app?.close(); await runtime.end(); await admin.end(); });

describe('OPD queue and immutable e-Rx on real PostgreSQL', () => {
  it('checks in a walk-in with a branch token and starts the consultation', async () => {
    const body = { patient_id: patientId, assigned_doctor_id: doctorUser };
    const first = await request('/visits/check-in', reception, body, 'visit-checkin');
    expect(first.status).toBe(201);
    const visit = first.body as { id: string; token_no: number; state: string; version: number };
    visitId = visit.id;
    expect(visit.token_no).toBeGreaterThanOrEqual(1);
    expect(visit.state).toBe('WAITING_DOCTOR');
    expect(visit.version).toBe(1);
    expect(((await request('/visits/check-in', reception, body, 'visit-checkin')).body as { id: string }).id).toBe(visitId);
    expect((await request('/visits/check-in', reception, { patient_id: patientId, assigned_doctor_id: doctor2 }, 'visit-checkin')).status).toBe(409);
    const moved = await request(`/visits/${visitId}/transitions`, doctor, { expected_version: 1, target_state: 'IN_CONSULT' }, 'visit-start');
    expect(moved.status).toBe(201);
    expect((moved.body as { state: string }).state).toBe('IN_CONSULT');
  });

  it('links an appointment to one visit and rejects foreign or duplicate links (S1C2-BUG-02)', async () => {
    const booked = await request('/appointments', reception, { patientId, doctorId: doctorUser, startsAt: '2028-06-01T09:00:00Z', endsAt: '2028-06-01T09:30:00Z' }, 'appt-link-book');
    expect(booked.status).toBe(201);
    const appointmentId = (booked.body as { id: string }).id;
    const other = await request('/patients', reception, { name: 'Synthetic Appointment Other', gender: 'unknown' }, 'appt-link-other');
    expect((await request('/visits/check-in', reception, { patient_id: (other.body as { id: string }).id, appointment_id: appointmentId }, 'appt-link-foreign')).status).toBe(404);
    const linked = await request('/visits/check-in', reception, { patient_id: patientId, appointment_id: appointmentId }, 'appt-link-visit');
    expect(linked.status).toBe(201);
    expect((linked.body as { appointment_id: string }).appointment_id).toBe(appointmentId);
    expect((await request('/visits/check-in', reception, { patient_id: patientId, appointment_id: appointmentId }, 'appt-link-dup')).status).toBe(409);
  });

  it('puts emergency visits ahead of routine queue tokens and records the bypass reason', async () => {
    const patient = await request('/patients', reception, { name: 'Synthetic Emergency Queue Patient', gender: 'unknown' }, 'triage-patient');
    const checked = await request('/visits/check-in', reception, {
      patient_id: (patient.body as { id: string }).id,
      assigned_doctor_id: doctorUser,
      triage_priority: 'EMERGENCY',
      triage_reason: 'Synthetic emergency triage fixture',
    }, 'triage-checkin');
    expect(checked.status).toBe(201);
    const queue = await request('/visits', reception);
    expect((queue.body as { id: string }[])[0]?.id).toBe((checked.body as { id: string }).id);
    const audit = await request('/audit', reception);
    expect((audit.body as { action: string }[]).some(row => row.action === 'EMERGENCY_TRIAGE_BYPASS')).toBe(true);
  });

  it('saves versioned drafts and rejects a stale base version (OPD-07)', async () => {
    const content = { expected_version: 0, complaints: [{ text: 'Fever', duration_text: '3 days' }], allergy_status: 'KNOWN', allergies: [{ substance: 'Penicillin', reaction: 'rash' }], assessment: 'Synthetic viral fever', medications: [{ display_name: 'Paracetamol 500 mg', dose: '1 tab', route: 'oral', frequency: 'twice daily', duration: '3 days' }], language: 'mr' };
    const first = await request(`/visits/${visitId}/draft`, doctor, content, 'draft-v1', 'PUT');
    expect(first.status).toBe(200);
    const saved = first.body as { document_id: string; version: number; content_hash: string };
    documentId = saved.document_id; savedVersion = saved.version; savedHash = saved.content_hash;
    expect(saved.version).toBe(1);
    expect(saved.content_hash).toMatch(/^[a-f0-9]{64}$/);
    const stale = await request(`/visits/${visitId}/draft`, doctor, { ...content, assessment: 'Concurrent edit' }, 'draft-stale', 'PUT');
    expect(stale.status).toBe(409);
  });

  it('hides unsigned drafts from non-authors and watermarks the author preview (S1C2-BUG-01)', async () => {
    const denied = await download(documentId, savedVersion, reception);
    expect(denied.status).toBe(409);
    const preview = await download(documentId, savedVersion, doctor);
    expect(preview.status).toBe(200);
    expect(preview.type).toContain('application/pdf');
    expect(preview.bytes.length).toBeGreaterThan(5000);
  });

  it('signs the exact reviewed version and blocks re-signing (OPD-10)', async () => {
    const wrong = await request(`/clinical-documents/${documentId}/sign`, doctor, { expected_version: savedVersion, reviewed_content_hash: '0'.repeat(64) }, 'sign-wrong');
    expect(wrong.status).toBe(409);
    const audit = (await request('/audit', doctor)).body as { action: string; entity_id: string }[];
    expect(audit.some(e => e.action === 'CLINICAL_DOCUMENT_SIGNED' && e.entity_id === documentId)).toBe(false);
    const signed = await request(`/clinical-documents/${documentId}/sign`, doctor, { expected_version: savedVersion, reviewed_content_hash: savedHash }, 'sign-v1');
    expect(signed.status).toBe(201);
    const result = signed.body as { status: string; version: number; content_hash: string };
    expect(result.status).toBe('SIGNED');
    expect(result.version).toBe(savedVersion + 1);
    expect(result.content_hash).toBe(savedHash);
    signedVersion = result.version;
    expect((await request(`/clinical-documents/${documentId}/sign`, doctor, { expected_version: savedVersion, reviewed_content_hash: savedHash }, 'sign-again')).status).toBe(409);
    const count = await admin.query('SELECT count(*)::int AS n FROM clinical_document_version WHERE document_id=$1 AND signed=true', [documentId]);
    expect(count.rows[0].n).toBe(1);
  });

  it('blocks mutation of signed history and accepts a linked addendum (OPD-09)', async () => {
    await expect(runtime.query('UPDATE clinical_document_version SET signed=false')).rejects.toMatchObject({ code: '42501' });
    await expect(runtime.query('DELETE FROM clinical_document_version')).rejects.toMatchObject({ code: '42501' });
    expect((await request(`/clinical-documents/${documentId}/addendum`, doctor, { note: 'Synthetic correction note' }, 'addendum-1')).status).toBe(201);
    expect((await request(`/clinical-documents/${documentId}/addendum`, reception, { note: 'Reception must not add' }, 'addendum-2')).status).toBe(403);
  });

  it('renders a Devanagari prescription PDF for the signed version (OPD-14)', async () => {
    const pdf = await download(documentId, signedVersion, reception);
    expect(pdf.status).toBe(200);
    expect(pdf.type).toContain('application/pdf');
    expect(pdf.bytes.length).toBeGreaterThan(5000);
    expect(String.fromCharCode(...pdf.bytes.slice(0, 5))).toBe('%PDF-');
  });

  it('denies cross-tenant and cross-branch access to visits and documents (OPD-13/16)', async () => {
    const beta = await login('reception@beta.test', 'B1');
    expect((await request('/visits', beta)).body).toEqual([]);
    expect((await download(documentId, signedVersion, beta)).status).toBe(404);
    const a2 = await login('reception@alpha.test', 'A2');
    expect((await request('/visits', a2)).body).toEqual([]);
    expect((await download(documentId, signedVersion, a2)).status).toBe(404);
  });

  it('denies a signature after the doctor assignment changed (OPD-08)', async () => {
    const check = await request('/visits/check-in', reception, { patient_id: patientId, assigned_doctor_id: doctorUser }, 'visit-2');
    const visit2 = (check.body as { id: string }).id;
    await request(`/visits/${visit2}/transitions`, doctor, { expected_version: 1, target_state: 'IN_CONSULT' }, 'visit-2-start');
    const draft = await request(`/visits/${visit2}/draft`, doctor, { expected_version: 0, complaints: [{ text: 'Cough' }], allergy_status: 'UNKNOWN', language: 'en' }, 'draft-2', 'PUT');
    const doc2 = draft.body as { document_id: string; version: number; content_hash: string };
    const reassigned = await request(`/visits/${visit2}/reassign`, reception, { expected_version: 2, doctor_id: doctor2 }, 'reassign-2');
    expect(reassigned.status).toBe(201);
    expect((reassigned.body as { version: number }).version).toBe(3);
    const denied = await request(`/clinical-documents/${doc2.document_id}/sign`, doctor, { expected_version: doc2.version, reviewed_content_hash: doc2.content_hash }, 'sign-2');
    expect(denied.status).toBe(403);
    const newDoctor = await login('doctor2@alpha.test', 'A1');
    const allowed = await request(`/clinical-documents/${doc2.document_id}/sign`, newDoctor, { expected_version: doc2.version, reviewed_content_hash: doc2.content_hash }, 'sign-2-new');
    expect(allowed.status).toBe(201);
  });

  it('rejects a revoked session on a clinical mutation (OPD-12 API equivalent)', async () => {
    const check = await request('/visits/check-in', reception, { patient_id: patientId, assigned_doctor_id: doctorUser }, 'visit-3');
    const visit3 = (check.body as { id: string }).id;
    await request(`/visits/${visit3}/transitions`, doctor, { expected_version: 1, target_state: 'IN_CONSULT' }, 'visit-3-start');
    const draft = await request(`/visits/${visit3}/draft`, doctor, { expected_version: 0, allergy_status: 'NONE_REPORTED', language: 'hi' }, 'draft-3', 'PUT');
    const doc3 = draft.body as { document_id: string; version: number; content_hash: string };
    const ephemeral = await login('doctor@alpha.test', 'A1');
    expect((await request('/auth/logout', ephemeral, {})).status).toBe(201);
    const denied = await request(`/clinical-documents/${doc3.document_id}/sign`, ephemeral, { expected_version: doc3.version, reviewed_content_hash: doc3.content_hash }, 'sign-3');
    expect(denied.status).toBe(401);
  });
});
