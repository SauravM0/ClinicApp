import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFile } from 'node:process';
import { Pool } from '../../src/node_modules/pg';
import { createApp } from '../../src/apps/api/app';
import { Store } from '../../src/apps/api/store';
import { randomUUID } from 'node:crypto';
loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();
let app: Awaited<ReturnType<typeof createApp>>;
let origin: string;
let tokenA: string;
let tokenB: string;
let tokenA2: string;
let patientId: string;
let doctorId: string;
const runtime = new Pool({ connectionString: process.env.DATABASE_URL });
async function request(path: string, token?: string, body?: unknown, key?: string) {
  const res = await fetch(origin + path, { method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
}
beforeAll(async () => { app = await createApp(); await app.listen(0, '127.0.0.1'); origin = await app.getUrl(); });
afterAll(async () => { await app?.close(); await runtime.end(); });

describe('real PostgreSQL HTTP foundation', () => {
  it('rejects missing authentication', async () => { expect((await request('/patients')).status).toBe(401); });
  it('authenticates only real credentials and authorized branch memberships', async () => {
    expect((await request('/auth/login', undefined, { email: 'reception@alpha.test', password: 'wrong', branchCode: 'A1' })).status).toBe(401);
    expect((await request('/auth/login', undefined, { email: 'reception@alpha.test', password: process.env.DEMO_PASSWORD, branchCode: 'B1' })).status).toBe(401);
    const login = async (email: string, branchCode: string) => request('/auth/login', undefined, { email, password: process.env.DEMO_PASSWORD, branchCode });
    const a = await login('reception@alpha.test', 'A1'); expect(a.status).toBe(201); tokenA = a.body.token;
    const a2 = await login('reception@alpha.test', 'A2'); expect(a2.status).toBe(201); tokenA2 = a2.body.token;
    const b = await login('reception@beta.test', 'B1'); expect(b.status).toBe(201); tokenB = b.body.token;
  });
  it('registers a patient without DOB, phone or ABHA and writes audit atomically', async () => {
    const res = await request('/patients', tokenA, { name: 'Synthetic Patient' }, 'patient-one');
    expect(res.status).toBe(201); patientId = res.body.id;
    expect(res.body.uhid).toMatch(/^ALPHA-\d{2}-\d{7}$/);
    expect(res.body.abha_verified).toBe(false); expect(res.body.dob).toBeNull();
    const audit = await request('/audit', tokenA); expect(audit.body.some((e: { entity_id: string; action: string }) => e.entity_id === patientId && e.action === 'PATIENT_REGISTERED')).toBe(true);
  });
  it('replays registration exactly once and rejects a changed-payload replay', async () => {
    const replay = await request('/patients', tokenA, { name: 'Synthetic Patient' }, 'patient-one');
    expect(replay.body.id).toBe(patientId);
    expect((await request('/patients', tokenA, { name: 'Different' }, 'patient-one')).status).toBe(409);
    const audit = await request('/audit', tokenA); expect(audit.body.filter((e: { entity_id: string }) => e.entity_id === patientId)).toHaveLength(1);
  });
  it('keeps tenant data invisible and refuses caller-selected scope', async () => {
    expect((await request(`/patients/${patientId}`, tokenB)).status).toBe(404);
    expect((await request('/patients', tokenB)).body).toEqual([]);
    expect((await request('/patients', tokenA, { name: 'Forged', tenant_id: 'fake' }, 'forged')).status).toBe(400);
  });
  it('exports basic FHIR Patient without asserting unvalidated profile conformance', async () => {
    const res = await request(`/patients/${patientId}/fhir`, tokenA);
    expect(res.body.resourceType).toBe('Patient'); expect(res.body.name).toEqual([{ text: 'Synthetic Patient' }]);
    expect(res.body.meta?.profile).toBeUndefined();
  });
  it('lists only doctors authorized for the session branch', async () => {
    const res = await request('/doctors', tokenA); expect(res.status).toBe(200);
    const doctors = res.body as { id: string; display_name: string }[];
    expect(doctors.length).toBeGreaterThanOrEqual(1);
    doctorId = (doctors.find(d => d.display_name === 'Dr. Synthetic Alpha') ?? doctors[0]).id;
  });
  it('preserves calendar DOB across database storage, replay and FHIR export in India timezone', async () => {
    const input = { name: 'DOB regression', dob: '2000-01-01' };
    const created = await request('/patients',tokenA,input,'dob-regression');
    expect(created.body.dob).toBe('2000-01-01');
    const replay = await request('/patients',tokenA,input,'dob-regression');
    expect(replay.body.dob).toBe('2000-01-01');
    expect((await request(`/patients/${created.body.id}/fhir`,tokenA)).body.birthDate).toBe('2000-01-01');
  });
  it('rejects missing idempotency keys and invalid appointment intervals', async () => {
    expect((await request('/patients', tokenA, { name: 'No key' })).status).toBe(400);
    expect((await request('/appointments', tokenA, { patientId, doctorId, startsAt: '2027-01-02T10:00:00Z', endsAt: '2027-01-02T09:00:00Z' }, 'invalid-time')).status).toBe(400);
  });
  it('serializes concurrent overlapping bookings and preserves adjacent slots', async () => {
    const booking = { patientId, doctorId, startsAt: '2027-01-02T09:00:00Z', endsAt: '2027-01-02T09:30:00Z' };
    const results = await Promise.all([request('/appointments', tokenA, booking, 'slot-one'), request('/appointments', tokenA, booking, 'slot-two')]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const adjacent = await request('/appointments', tokenA, { ...booking, startsAt: booking.endsAt, endsAt: '2027-01-02T10:00:00Z' }, 'slot-three'); expect(adjacent.status).toBe(201);
    const replay = await request('/appointments', tokenA, { ...booking, startsAt: booking.endsAt, endsAt: '2027-01-02T10:00:00Z' }, 'slot-three'); expect(replay.body.id).toBe(adjacent.body.id);
  });
  it('keeps branch appointments/audit scoped and denies cross-tenant patient references', async () => {
    expect((await request('/appointments', tokenA2)).body).toEqual([]);
    expect((await request('/audit', tokenA2)).body).toEqual([]);
    const bDoctor = (await request('/doctors', tokenB)).body[0].id;
    expect((await request('/appointments', tokenB, { patientId, doctorId: bDoctor, startsAt: '2027-01-03T09:00:00Z', endsAt: '2027-01-03T09:30:00Z' }, 'cross-patient')).status).toBe(404);
  });
  it('uses a non-owner NOBYPASSRLS runtime and missing scope sees no patient rows', async () => {
    const role = await runtime.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    expect((await runtime.query('SELECT * FROM patient')).rows).toEqual([]);
  });
  it('prevents audit mutation even for an authenticated runtime role', async () => {
    await expect(runtime.query("UPDATE audit_event SET action='TAMPERED'")).rejects.toMatchObject({ code: '42501' });
    await expect(runtime.query('DELETE FROM audit_event')).rejects.toMatchObject({ code: '42501' });
  });
  it('rechecks current role inside the mutation transaction after authentication', async () => {
    const store = app.get(Store);
    const scope = await store.authenticate(`Bearer ${tokenA}`);
    const url = new URL(process.env.DATABASE_ADMIN_URL!); url.pathname='/clinic_test';
    const admin = new Pool({connectionString:url.toString()});
    try {
      await admin.query("UPDATE membership SET role='doctor' WHERE user_id=$1 AND branch_id=$2",[scope.user_id,scope.branch_id]);
      await expect(store.register(scope,{name:'Forbidden after downgrade'},'stale-role',randomUUID())).rejects.toMatchObject({status:403});
    } finally {
      await admin.query("UPDATE membership SET role='reception' WHERE user_id=$1 AND branch_id=$2",[scope.user_id,scope.branch_id]); await admin.end();
    }
  });
  it('revokes an opaque session on logout', async () => {
    expect((await request('/auth/logout', tokenA, {})).status).toBe(201);
    expect((await request('/patients', tokenA)).status).toBe(401);
  });
});
