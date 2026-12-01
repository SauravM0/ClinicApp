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
let guardianId = '';
let guardianUhid = '';
let guardianPhone = '';
let dependentId = '';
let otherId = '';
let hiddenId = '';
let hiddenUhid = '';
let hiddenPhone = '';
let otpId = '';
let otpUhid = '';
let otpPhone = '';
let verifyId = '';
let verifyUhid = '';
let verifyPhone = '';
let logoutId = '';
let logoutUhid = '';
let logoutPhone = '';
let visitId = '';
let guardianToken = '';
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
async function createPatient(name: string, phone: string | undefined, idempotencyKey: string) {
  const res = await call('POST', '/patients', reception, { name, gender: 'female', ...(phone ? { phone } : {}) }, idempotencyKey);
  expect(res.status).toBe(201);
  return res.body as { id: string; uhid: string };
}
async function issuePatientToken(phone: string, uhid: string) {
  const challenge = await call('POST', '/patient/auth/otp/request', undefined, { phone, uhid });
  expect(challenge.status).toBe(201);
  const otp = (challenge.body as { dev_otp?: string }).dev_otp;
  expect(otp).toMatch(/^\d{6}$/);
  const verified = await call('POST', '/patient/auth/otp/verify', undefined, { challenge_id: (challenge.body as { id: string }).id, otp });
  expect(verified.status).toBe(201);
  return (verified.body as { token: string }).token;
}

beforeAll(async () => {
  app = await createApp(); await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  reception = await login('reception@alpha.test');
  const stamp = Date.now().toString().slice(-9);
  const guardian = await createPatient('QA Guardian', guardianPhone = `8${stamp}`, 's2c2-guardian');
  guardianId = guardian.id; guardianUhid = guardian.uhid;
  const dependent = await createPatient('QA Dependent', undefined, 's2c2-dependent');
  dependentId = dependent.id;
  const other = await createPatient('QA Other', undefined, 's2c2-other');
  otherId = other.id;
  const hidden = await createPatient('QA Hidden OTP', hiddenPhone = `7${stamp}`, 's2c2-hidden');
  hiddenId = hidden.id; hiddenUhid = hidden.uhid;
  const otp = await createPatient('QA OTP Limit', otpPhone = `6${stamp}`, 's2c2-otp-limit');
  otpId = otp.id; otpUhid = otp.uhid;
  const verify = await createPatient('QA Verify Limit', verifyPhone = `5${stamp}`, 's2c2-verify-limit');
  verifyId = verify.id; verifyUhid = verify.uhid;
  const logout = await createPatient('QA Logout', logoutPhone = `4${stamp}`, 's2c2-logout');
  logoutId = logout.id; logoutUhid = logout.uhid;
  const linked = await call('POST', '/patient-guardian-links', reception,
    { guardian_patient_id: guardianId, dependent_patient_id: dependentId, relation: 'parent', vpc_verified: false }, 's2c2-link');
  expect(linked.status).toBe(201);
  await admin.query('UPDATE patient_guardian_link SET vpc_verified=true,vpc_verified_at=now() WHERE dependent_patient_id=$1', [dependentId]);
  const visit = await call('POST', '/visits/check-in', reception, { patient_id: guardianId }, 's2c2-visit');
  expect(visit.status).toBe(201);
  visitId = (visit.body as { id: string }).id;
  guardianToken = await issuePatientToken(guardianPhone, guardianUhid, );
});
afterAll(async () => { await app?.close(); await admin.end(); });

describe('Sprint 2 Cycle 2 QA fixes on real PostgreSQL', () => {
  it('never returns dev_otp outside NODE_ENV=test', async () => {
    const originalEnv = process.env.NODE_ENV;
    const originalSandbox = process.env.ALLOW_SANDBOX_ADAPTERS;
    try {
      process.env.NODE_ENV = 'development';
      process.env.ALLOW_SANDBOX_ADAPTERS = 'true';
      const res = await call('POST', '/patient/auth/otp/request', undefined, { phone: hiddenPhone, uhid: hiddenUhid });
      expect(res.status).toBe(201);
      expect(res.body).not.toHaveProperty('dev_otp');
    } finally {
      if (originalEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = originalEnv;
      if (originalSandbox === undefined) delete process.env.ALLOW_SANDBOX_ADAPTERS; else process.env.ALLOW_SANDBOX_ADAPTERS = originalSandbox;
    }
    void hiddenId;
  });

  it('rate-limits repeated OTP requests by IP and phone', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await call('POST', '/patient/auth/otp/request', undefined, { phone: otpPhone, uhid: otpUhid });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
    void otpId;
  });

  it('rate-limits repeated OTP verification attempts by IP and phone', async () => {
    const challenge = await call('POST', '/patient/auth/otp/request', undefined, { phone: verifyPhone, uhid: verifyUhid });
    expect(challenge.status).toBe(201);
    const challengeId = (challenge.body as { id: string }).id;
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await call('POST', '/patient/auth/otp/verify', undefined, { challenge_id: challengeId, otp: '000000' })).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    void verifyId;
  });

  it('invalidates a patient session on logout', async () => {
    const token = await issuePatientToken(logoutPhone, logoutUhid);
    expect((await call('GET', '/patient/profiles', token)).status).toBe(200);
    const loggedOut = await call('POST', '/patient/auth/logout', token);
    expect(loggedOut.status).toBe(201);
    expect((await call('GET', '/patient/profiles', token)).status).toBe(401);
    void logoutId;
  });

  it('scopes the guardian portal to a verified dependent and active patient context', async () => {
    const profiles = await call('GET', '/patient/profiles', guardianToken);
    expect((profiles.body as { id: string }[]).map(p => p.id)).toEqual(expect.arrayContaining([guardianId, dependentId]));
    const denied = await call('POST', '/patient/context', guardianToken, { patient_id: otherId });
    expect(denied.status).toBe(403);
    const switched = await call('POST', '/patient/context', guardianToken, { patient_id: dependentId });
    expect(switched.status).toBe(201);
    expect(switched.body).toMatchObject({ active_patient_id: dependentId });
    const abha = await call('POST', '/patient/abha/verify', guardianToken, { abha_number: '23456789012345' });
    expect(abha.status).toBe(201);
    expect((abha.body as { patient_id: string }).patient_id).toBe(dependentId);
    const back = await call('POST', '/patient/context', guardianToken, { patient_id: guardianId });
    expect(back.status).toBe(201);
  });

  it('syncs verified ABHA to the patient row and restores FORCE RLS on consent_event', async () => {
    const verified = await call('POST', '/patient/abha/verify', guardianToken, { abha_number: '34567890123456' });
    expect(verified.status).toBe(201);
    const row = await admin.query('SELECT abha,abha_verified,abha_cipher,abha_hmac,pii_key_version FROM patient WHERE id=$1', [guardianId]);
    expect(row.rows[0]).toMatchObject({ abha: null, abha_verified: true, pii_key_version: 1 });
    expect(row.rows[0].abha_cipher).toMatch(/^v2\.\d+\./);
    expect(row.rows[0].abha_hmac).toMatch(/^[0-9a-f]{64}$/);
    const hydrated = await call('GET', `/patients/${guardianId}`, reception);
    expect(hydrated.status).toBe(200);
    expect((hydrated.body as { abha: string }).abha).toBe('34567890123456');
    const rls = await admin.query("SELECT relforcerowsecurity FROM pg_class WHERE relname='consent_event'");
    expect(rls.rows[0].relforcerowsecurity).toBe(true);
  });

  it('records appointment reminders and drains them through the exact Utility template', async () => {
    const consent = await call('POST', '/patient-consents', reception, { patient_id: guardianId,
      purpose: 'APPOINTMENT_REMINDER', channel: 'WHATSAPP', language: 'en', active: true }, 's2c2-reminder-consent');
    expect(consent.status).toBe(201);
    const queued = await call('POST', '/outbox/whatsapp', reception, { patient_id: guardianId,
      template: 'appointment_reminder', language: 'en', purpose: 'APPOINTMENT_REMINDER',
      payload: { link: 'https://clinic.local/appointment/synthetic' } }, 's2c2-reminder-outbox');
    expect(queued.status).toBe(201);
    const result = await drainOutbox(10);
    expect(result.sent).toBeGreaterThanOrEqual(1);
    const row = await admin.query('SELECT status,template FROM outbox_event WHERE id=$1', [(queued.body as { id: string }).id]);
    expect(row.rows[0]).toMatchObject({ status: 'SENT', template: 'appointment_reminder' });
  });

  it('returns a FHIR bundle envelope with real resources for consented visits', async () => {
    const consent = await call('POST', '/patient-consents', reception, { patient_id: guardianId, purpose: 'ABDM_M2',
      channel: 'ABDM', language: 'en', active: true, consent_artefact_id: 's2c2-artefact' }, 's2c2-m2-consent');
    expect(consent.status).toBe(201);
    const res = await call('POST', '/patient/abdm/bundles', guardianToken, { visit_id: visitId, consent_artefact_id: 's2c2-artefact' });
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('bundle');
    expect(res.body.bundle).not.toHaveProperty('fidelius');
    const types = (res.body.bundle as { entry: { resource: { resourceType: string } }[] }).entry.map(e => e.resource.resourceType);
    expect(types).toEqual(expect.arrayContaining(['Patient', 'Practitioner', 'Organization', 'Encounter']));
    expect(types).not.toContain('MedicationRequest');
  });
});
