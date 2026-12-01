import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { loadEnvFile } from 'node:process';
import { createApp } from '../../apps/api/app';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();

let app: Awaited<ReturnType<typeof createApp>>;
let origin = '';
let oldToken = '';

async function call(method: string, path: string, token?: string) {
  const response = await fetch(origin + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

beforeAll(async () => {
  execFileSync('node', ['scripts/setup.mjs', '--test'], { stdio: 'ignore' });
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  const login = await fetch(origin + '/api/v1/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'reception@alpha.test', password: process.env.DEMO_PASSWORD, branchCode: 'A1' }),
  });
  oldToken = (await login.json() as { token: string }).token;
});

afterAll(async () => { await app?.close(); });

describe('staff session rotation', () => {
  it('rotates a live bearer token once, preserves branch context and audits the rotation', async () => {
    const attempts = await Promise.all([
      call('POST', '/api/v1/auth/refresh', oldToken),
      call('POST', '/api/v1/auth/refresh', oldToken),
    ]);
    expect(attempts.map(result => result.status).sort()).toEqual([201, 401]);
    const refreshed = attempts.find(result => result.status === 201)!;
    expect(refreshed.body.expiresIn).toBe(8 * 60 * 60);
    const newToken = refreshed.body.token as string;
    expect(newToken).toBeTruthy();
    expect((await call('GET', '/api/v1/context', newToken)).status).toBe(200);
    expect((await call('GET', '/api/v1/context', oldToken)).status).toBe(401);
    expect((await call('POST', '/api/v1/auth/refresh', oldToken)).status).toBe(401);
    const audit = await call('GET', '/api/v1/audit', newToken);
    expect((audit.body as unknown as { action: string }[]).some(row => row.action === 'STAFF_SESSION_REFRESHED')).toBe(true);
  });
});
