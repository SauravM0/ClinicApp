import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFile } from 'node:process';
import { Pool } from '../../src/node_modules/pg';
import { createApp } from '../../src/apps/api/app';
import { drainOutbox } from '../../src/apps/api/worker';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();
const adminUrl = new URL(process.env.DATABASE_ADMIN_URL!);
adminUrl.pathname = '/clinic_test';
process.env.DATABASE_ADMIN_URL = adminUrl.toString();

let app: Awaited<ReturnType<typeof createApp>>;
let origin = '';
let reception = '';
let patientToken = '';
let patientId = '';
let uhid = '';
let phone = '';
let minorId = '';
let visitId = '';
const admin = new Pool({ connectionString: adminUrl.toString() });
type Json = Record<string, unknown>;

async function call(method: string, path: string, token?: string, body?: unknown, key?: string) {
  const res = await fetch(origin + path, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* keep raw text */ }
  return { status: res.status, body: parsed as Json };
}
async function login(email: string) {
  const res = await call('POST', '/auth/login', undefined, { email, password: process.env.DEMO_PASSWORD, branchCode: 'A1' });
  expect(res.status).toBe(201);
  return (res.body as { token: string }).token;
}

beforeAll(async () => {
  app = await createApp(); await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  reception = await login('reception@alpha.test');
  phone = `9${String(Date.now()).slice(-9)}`;
  const patient = await call('POST', '/patients', reception, { name: 'Portal Parent', gender: 'female', phone }, 'portal-parent');
  expect(patient.status).toBe(201);
  patientId = (patient.body as { id: string }).id;
  uhid = (patient.body as { uhid: string }).uhid;
  const minor = await call('POST', '/patients', reception, { name: 'Portal Minor', gender: 'male', dob: '2015-01-01', dob_precision: 'EXACT' }, 'portal-minor');
  minorId = (minor.body as { id: string }).id;
  const visit = await call('POST', '/visits/check-in', reception, { patient_id: patientId }, 'portal-visit');
  visitId = (visit.body as { id: string }).id;
});
afterAll(async () => { await app?.close(); await admin.end(); });

describe('Sprint 2 patient portal, ABDM and WhatsApp outbox on real PostgreSQL', () => {
  it('issues a patient-scoped token through the sandbox OTP flow', async () => {
    const challenge = await call('POST', '/patient/auth/otp/request', undefined, { phone, uhid });
    expect(challenge.status).toBe(201);
    const otp = (challenge.body as { dev_otp: string }).dev_otp;
    expect(otp).toMatch(/^\d{6}$/);
    const verified = await call('POST', '/patient/auth/otp/verify', undefined, { challenge_id: (challenge.body as { id: string }).id, otp });
    expect(verified.status).toBe(201);
    patientToken = (verified.body as { token: string }).token;
    expect((verified.body as { patients: { id: string }[] }).patients).toEqual([expect.objectContaining({ id: patientId })]);
  });

  it('never accepts a patient token on staff endpoints', async () => {
    expect((await call('GET', '/patients', patientToken)).status).toBe(401);
    expect((await call('GET', '/invoices', patientToken)).status).toBe(401);
  });

  it('reveals a linked minor only after verifiable parental consent', async () => {
    const linked = await call('POST', '/patient-guardian-links', reception,
      { guardian_patient_id: patientId, dependent_patient_id: minorId, relation: 'parent', vpc_verified: false }, 'guardian-link');
    expect(linked.status).toBe(201);
    const before = await call('GET', '/patient/profiles', patientToken);
    expect((before.body as { id: string }[]).map(p => p.id)).toEqual([patientId]);
    await admin.query('UPDATE patient_guardian_link SET vpc_verified=true,vpc_verified_at=now() WHERE dependent_patient_id=$1', [minorId]);
    const after = await call('GET', '/patient/profiles', patientToken);
    expect((after.body as { id: string }[]).map(p => p.id)).toContain(minorId);
  });

  it('records ABHA verification source and timestamp separately from registration', async () => {
    const verified = await call('POST', '/patient/abha/verify', patientToken, { abha_number: '12345678901234' });
    expect(verified.status).toBe(201);
    const row = await admin.query('SELECT verified_at,verification_source FROM abha_verification WHERE patient_id=$1', [patientId]);
    expect(row.rows[0].verification_source).toBe('ABHA_SCAN_SHARE_SANDBOX');
    expect(row.rows[0].verified_at).not.toBeNull();
  });

  it('requires a valid ABDM M2 consent artefact before compiling a FHIR bundle', async () => {
    const denied = await call('POST', '/patient/abdm/bundles', patientToken, { visit_id: visitId, consent_artefact_id: 'artefact-missing' });
    expect(denied.status).toBe(403);
    const consent = await call('POST', '/patient-consents', reception, { patient_id: patientId, purpose: 'ABDM_M2',
      channel: 'ABDM', language: 'en', active: true, consent_artefact_id: 'artefact-1' }, 'm2-consent');
    expect(consent.status).toBe(201);
    const bundle = await call('POST', '/patient/abdm/bundles', patientToken, { visit_id: visitId, consent_artefact_id: 'artefact-1' });
    expect(bundle.status).toBe(201);
    const serialised = JSON.stringify(bundle.body);
    expect(serialised).toContain('OPConsultRecord');
    expect(serialised).toContain('PrescriptionRecord');
    expect(bundle.body).toMatchObject({ fidelius: { curve: 'short-weierstrass-curve25519', status: 'VALIDATION_PENDING' } });
  });

  it('drains WhatsApp Utility messages only while consent is active', async () => {
    const consent = await call('POST', '/patient-consents', reception, { patient_id: patientId, purpose: 'RX_DELIVERY',
      channel: 'WHATSAPP', language: 'hi', active: true }, 'wa-consent');
    expect(consent.status).toBe(201);
    const queued = await call('POST', '/outbox/whatsapp', reception, { patient_id: patientId, template: 'opd_rx',
      language: 'hi', purpose: 'RX_DELIVERY', payload: { link: 'https://clinic.local/rx/synthetic' } }, 'wa-outbox-1');
    expect(queued.status).toBe(201);
    const eventId = (queued.body as { id: string }).id;
    const result = await drainOutbox(10);
    expect(result.sent).toBeGreaterThanOrEqual(1);
    const sent = await admin.query('SELECT status,provider_message_id,language FROM outbox_event WHERE id=$1', [eventId]);
    expect(sent.rows[0]).toMatchObject({ status: 'SENT', language: 'hi' });
    expect(sent.rows[0].provider_message_id).toMatch(/^wa_/);

    await admin.query("UPDATE consent_event SET active=false,withdrawn_at=now() WHERE patient_id=$1 AND purpose='RX_DELIVERY'", [patientId]);
    const withdrawn = await call('POST', '/outbox/whatsapp', reception, { patient_id: patientId, template: 'opd_rx',
      language: 'mr', purpose: 'RX_DELIVERY', payload: { link: 'https://clinic.local/rx/synthetic' } }, 'wa-outbox-2');
    expect(withdrawn.status).toBe(201);
    await drainOutbox(10);
    const skipped = await admin.query('SELECT status FROM outbox_event WHERE id=$1', [(withdrawn.body as { id: string }).id]);
    expect(skipped.rows[0].status).toBe('SKIPPED_NO_CONSENT');
  });
});
