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

describe('Module 2: Reception & Front-Desk Operations on real PostgreSQL', () => {
  it('supports patient demographic updates, appointment reschedule/cancel, and booked vs walk-in check-in', async () => {
    const reception = (await call('POST', '/auth/login', undefined, {
      email: 'reception@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;

    const doctors = (await call('GET', '/doctors', reception)).body as { id: string; display_name: string }[];
    const doc1 = doctors[0].id;
    const doc2 = doctors[1].id;

    // 1. Register patient & update demographics + phone blind-index search.
    const reg = await call('POST', '/patients', reception, {
      name: 'Reception Flow Patient',
      dob: '1992-05-14',
      gender: 'female',
      phone: '+919811111111',
    }, randomUUID());
    expect(reg.status).toBe(201);
    const patientId = reg.body.id as string;

    const foundByOldPhone = await call('GET', '/patients?q=%2B919811111111', reception);
    expect(foundByOldPhone.status).toBe(200);
    expect((foundByOldPhone.body as { id: string }[]).some(p => p.id === patientId)).toBe(true);

    const updated = await call('PUT', `/patients/${patientId}`, reception, {
      name: 'Reception Updated Patient',
      phone: '+919822222222',
    }, randomUUID());
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('Reception Updated Patient');
    expect(updated.body.phone).toBe('+919822222222');

    const foundByNewPhone = await call('GET', '/patients?q=%2B919822222222', reception);
    expect((foundByNewPhone.body as { id: string }[]).some(p => p.id === patientId)).toBe(true);

    // 2. Book two appointments, test reschedule conflict & success, then cancel one.
    const appt1 = await call('POST', '/appointments', reception, {
      patientId,
      doctorId: doc1,
      startsAt: '2029-03-10T09:00:00Z',
      endsAt: '2029-03-10T09:30:00Z',
    }, randomUUID());
    expect(appt1.status).toBe(201);

    const appt2 = await call('POST', '/appointments', reception, {
      patientId,
      doctorId: doc1,
      startsAt: '2029-03-10T10:00:00Z',
      endsAt: '2029-03-10T10:30:00Z',
    }, randomUUID());
    expect(appt2.status).toBe(201);

    // Overlapping reschedule onto appt1 must return 409 Conflict.
    const conflict = await call('POST', `/appointments/${appt2.body.id}/reschedule`, reception, {
      startsAt: '2029-03-10T09:15:00Z',
      endsAt: '2029-03-10T09:45:00Z',
    }, randomUUID());
    expect(conflict.status).toBe(409);

    // Valid reschedule to doc2 succeeds.
    const rescheduled = await call('POST', `/appointments/${appt2.body.id}/reschedule`, reception, {
      doctorId: doc2,
      startsAt: '2029-03-10T09:15:00Z',
      endsAt: '2029-03-10T09:45:00Z',
    }, randomUUID());
    expect(rescheduled.status).toBe(201);
    expect(rescheduled.body.doctor_id).toBe(doc2);

    // Cancel appt1 and confirm cancelled appointment cannot be checked in.
    const cancelled = await call('POST', `/appointments/${appt1.body.id}/cancel`, reception, undefined, randomUUID());
    expect(cancelled.status).toBe(201);
    expect(cancelled.body.status).toBe('CANCELLED');

    const badCheckIn = await call('POST', '/visits/check-in', reception, {
      patient_id: patientId,
      appointment_id: appt1.body.id,
    }, randomUUID());
    expect(badCheckIn.status).toBe(409);

    // 3. Booked check-in auto-assigns booked doctor (WAITING_DOCTOR) and blocks duplicate check-in.
    const bookedVisit = await call('POST', '/visits/check-in', reception, {
      patient_id: patientId,
      appointment_id: appt2.body.id,
    }, randomUUID());
    expect(bookedVisit.status).toBe(201);
    expect(bookedVisit.body.doctor_id).toBe(doc2);
    expect(bookedVisit.body.state).toBe('WAITING_DOCTOR');

    const dupBooked = await call('POST', '/visits/check-in', reception, {
      patient_id: patientId,
      appointment_id: appt2.body.id,
    }, randomUUID());
    expect(dupBooked.status).toBe(409);

    // 4. Walk-in check-in starts CHECKED_IN and can be filtered and reassigned.
    const walkIn = await call('POST', '/visits/check-in', reception, {
      patient_id: patientId,
    }, randomUUID());
    expect(walkIn.status).toBe(201);
    expect(walkIn.body.state).toBe('CHECKED_IN');
    expect(walkIn.body.appointment_id).toBeNull();

    const filtered = await call('GET', `/visits?state=CHECKED_IN&q=${encodeURIComponent('Reception Updated')}`, reception);
    expect(filtered.status).toBe(200);
    expect((filtered.body as { id: string }[]).some(v => v.id === walkIn.body.id)).toBe(true);
  });
});
