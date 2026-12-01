import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { loadEnvFile } from 'node:process';
import { createApp } from '../../apps/api/app';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();

const alphaDoctorId = '10000000-0000-4000-8000-000000000102';
let app: Awaited<ReturnType<typeof createApp>>;
let origin = '';
let admin = '';
let reception = '';
let betaReception = '';

async function call(method: string, path: string, token?: string, body?: unknown, key?: string) {
  const response = await fetch(origin + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

async function login(email: string, branchCode: string) {
  const response = await call('POST', '/api/v1/auth/login', undefined, {
    email, password: process.env.DEMO_PASSWORD, branchCode,
  });
  expect(response.status).toBe(201);
  return response.body.token as string;
}

beforeAll(async () => {
  execFileSync('node', ['scripts/setup.mjs', '--test'], { stdio: 'ignore' });
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  admin = await login('admin@alpha.test', 'A1');
  reception = await login('reception@alpha.test', 'A1');
  betaReception = await login('reception@beta.test', 'B1');
});

afterAll(async () => { await app?.close(); });

describe('branch-scoped doctor specialty directory', () => {
  it('lists specialties, filters booking doctors, and restricts assignment to admins', async () => {
    const catalog = await call('GET', '/api/v1/specialties', reception);
    expect(catalog.status).toBe(200);
    const codes = (catalog.body as unknown as { code: string }[]).map(specialty => specialty.code);
    expect(codes).toEqual(expect.arrayContaining(['CARDIOLOGY', 'ENDOCRINOLOGY', 'DERMATOLOGY', 'ORTHOPAEDICS', 'PSYCHOLOGY']));

    const filtered = await call('GET', '/api/v1/doctors?specialty_code=CARDIOLOGY', reception);
    expect(filtered.status).toBe(200);
    const cardiologist = (filtered.body as unknown as { id: string; specialties: { code: string; is_primary: boolean; verification_status: string }[] }[])
      .find(doctor => doctor.id === alphaDoctorId);
    expect(cardiologist?.specialties).toContainEqual(expect.objectContaining({
      code: 'CARDIOLOGY', is_primary: true, verification_status: 'LOCAL_CAPTURE',
    }));

    const crossTenant = await call('GET', '/api/v1/doctors?specialty_code=CARDIOLOGY', betaReception);
    expect(crossTenant.status).toBe(200);
    expect(crossTenant.body).toEqual([]);

    const forbidden = await call('PUT', `/api/v1/doctors/${alphaDoctorId}/specialties`, reception, {
      specialties: [{ code: 'ENDOCRINOLOGY', is_primary: true }],
    }, 'specialty-nonadmin');
    expect(forbidden.status).toBe(403);

    const updated = await call('PUT', `/api/v1/doctors/${alphaDoctorId}/specialties`, admin, {
      specialties: [
        { code: 'ENDOCRINOLOGY', is_primary: true },
        { code: 'CARDIOLOGY', is_primary: false },
      ],
    }, 'specialty-admin-update');
    expect(updated.status).toBe(200);
    expect(updated.body.specialties).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'ENDOCRINOLOGY', is_primary: true, verification_status: 'LOCAL_CAPTURE' }),
      expect.objectContaining({ code: 'CARDIOLOGY', is_primary: false, verification_status: 'LOCAL_CAPTURE' }),
    ]));
    const endocrineDoctors = await call('GET', '/api/v1/doctors?specialty_code=ENDOCRINOLOGY', reception);
    expect((endocrineDoctors.body as unknown as { id: string }[]).some(doctor => doctor.id === alphaDoctorId)).toBe(true);

    const patient = await call('POST', '/api/v1/patients', reception, { name: 'Synthetic Endocrine Appointment' }, 'specialty-patient');
    expect(patient.status).toBe(201);
    const appointment = await call('POST', '/api/v1/appointments', reception, {
      patientId: patient.body.id,
      doctorId: alphaDoctorId,
      specialtyCode: 'ENDOCRINOLOGY',
      startsAt: '2035-02-03T09:00:00+05:30',
      endsAt: '2035-02-03T09:30:00+05:30',
    }, 'specialty-appointment');
    expect(appointment.status).toBe(201);
    expect(appointment.body.specialty_code).toBe('ENDOCRINOLOGY');
    const mismatched = await call('POST', '/api/v1/appointments', reception, {
      patientId: patient.body.id,
      doctorId: alphaDoctorId,
      specialtyCode: 'DERMATOLOGY',
      startsAt: '2035-02-03T10:00:00+05:30',
      endsAt: '2035-02-03T10:30:00+05:30',
    }, 'specialty-mismatch-appointment');
    expect(mismatched.status).toBe(422);
  });

  it('rejects duplicate specialties and assignments without one primary specialty', async () => {
    const duplicate = await call('PUT', `/api/v1/doctors/${alphaDoctorId}/specialties`, admin, {
      specialties: [
        { code: 'CARDIOLOGY', is_primary: true },
        { code: 'CARDIOLOGY', is_primary: false },
      ],
    }, 'specialty-duplicate');
    expect(duplicate.status).toBe(400);
    const noPrimary = await call('PUT', `/api/v1/doctors/${alphaDoctorId}/specialties`, admin, {
      specialties: [{ code: 'CARDIOLOGY', is_primary: false }],
    }, 'specialty-no-primary');
    expect(noPrimary.status).toBe(400);
  });
});
