import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { loadEnvFile } from 'node:process';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../apps/api/app';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();

let app: Awaited<ReturnType<typeof createApp>>;
let origin = '';
let reception = '';

async function call(method: string, path: string, token?: string, body?: unknown, key?: string) {
  const response = await fetch(origin + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

async function inBatches<T, R>(items: T[], batchSize: number, action: (item: T, index: number) => Promise<R>) {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += batchSize) {
    results.push(...await Promise.all(items.slice(offset, offset + batchSize).map((item, index) => action(item, offset + index))));
  }
  return results;
}

beforeAll(async () => {
  execFileSync('node', ['scripts/setup.mjs', '--test'], { stdio: 'ignore' });
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  const login = await call('POST', '/api/v1/auth/login', undefined, {
    email: 'reception@alpha.test', password: process.env.DEMO_PASSWORD, branchCode: 'A1',
  });
  reception = login.body.token as string;
});

afterAll(async () => { await app?.close(); });

describe('synthetic clinic arrival burst', () => {
  it('registers and checks in 400 walk-ins through 50-request arrival waves', async () => {
    const arrivalCount = 400;
    const runId = randomUUID();
    const patients = await inBatches(Array.from({ length: arrivalCount }, (_, index) => index), 50, index => call(
        'POST', '/api/v1/patients', reception,
        { name: `Synthetic Arrival ${runId.slice(0, 8)} ${index + 1}` },
        `arrival-patient-${runId}-${index}`,
      ));
    expect(patients.every(response => response.status === 201)).toBe(true);
    const patientIds = patients.map(response => response.body.id as string);
    expect(new Set(patientIds).size).toBe(arrivalCount);

    const visits = await inBatches(patientIds, 50, (patientId, index) => call(
      'POST', '/api/v1/visits/check-in', reception,
      { patient_id: patientId },
      `arrival-checkin-${runId}-${index}`,
    ));
    expect(visits.every(response => response.status === 201)).toBe(true);
    const tokenNumbers = visits.map(response => response.body.token_no as number);
    expect(new Set(tokenNumbers).size).toBe(arrivalCount);
    expect(visits.every(response => response.body.state === 'CHECKED_IN')).toBe(true);

    const queue = await call('GET', '/api/v1/visits', reception);
    const burstPatients = (queue.body as unknown as { patient_id: string }[])
      .filter(visit => patientIds.includes(visit.patient_id));
    expect(burstPatients).toHaveLength(arrivalCount);
  }, 120_000);
});
