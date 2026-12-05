import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFile } from 'node:process';
import { randomUUID } from 'node:crypto';
import { Pool } from '../../src/node_modules/pg';
import { createApp } from '../../src/apps/api/app';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();

let app: Awaited<ReturnType<typeof createApp>>;
let app2: Awaited<ReturnType<typeof createApp>>;
let origin: string;
let origin2: string;
const runtime = new Pool({ connectionString: process.env.DATABASE_URL });
const adminPool = new Pool({
  connectionString: (() => {
    const u = new URL(process.env.DATABASE_ADMIN_URL!);
    u.pathname = '/clinic_test';
    return u.toString();
  })(),
});

async function call(baseUrl: string, method: string, path: string, token?: string, body?: unknown, headers?: Record<string, string>) {
  const res = await fetch(baseUrl + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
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
  app2 = await createApp();
  await app2.listen(0, '127.0.0.1');
  origin2 = await app2.getUrl();
});

afterAll(async () => {
  await app?.close();
  await app2?.close();
  await runtime.end();
  await adminPool.end();
});

describe('Module 1: Auth, shared-NAT rate limiting, token refresh, RBAC & security audit', () => {
  it('keys staff login rate limits by (ip + email) so shared clinic NAT users are never locked out', async () => {
    const natIp = '203.0.113.55';
    const lockedEmail = `locked-${randomUUID()}@alpha.test`;
    for (let i = 0; i < 30; i += 1) {
      const r = await call(origin, 'POST', '/auth/login', undefined, {
        email: lockedEmail,
        password: 'wrong-password',
        branchCode: 'A1',
      }, { 'X-Forwarded-For': natIp });
      expect(r.status).toBe(401);
    }
    const blocked = await call(origin2, 'POST', '/auth/login', undefined, {
      email: lockedEmail,
      password: 'wrong-password',
      branchCode: 'A1',
    }, { 'X-Forwarded-For': natIp });
    expect(blocked.status).toBe(429);

    // A different staff user behind the exact same clinic NAT IP signs in cleanly.
    const innocent = await call(origin2, 'POST', '/auth/login', undefined, {
      email: 'doctor@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    }, { 'X-Forwarded-For': natIp });
    expect(innocent.status).toBe(201);
    expect(innocent.body.token).toBeTruthy();
    await call(origin, 'POST', '/auth/logout', innocent.body.token, {});
  });

  it('rotates staff tokens on refresh, rejects expired/old tokens, and records immutable security audit events', async () => {
    const login = await call(origin, 'POST', '/auth/login', undefined, {
      email: 'admin@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    }, { 'X-Forwarded-For': '198.51.100.10' });
    expect(login.status).toBe(201);
    const oldToken = login.body.token as string;

    const session = await call(origin, 'GET', '/auth/session', oldToken);
    expect(session.status).toBe(200);
    expect(session.body.role).toBe('admin');

    const refreshed = await call(origin, 'POST', '/auth/refresh', oldToken, {});
    expect(refreshed.status).toBe(201);
    const newToken = refreshed.body.token as string;
    expect(newToken).not.toBe(oldToken);

    // Old token must be invalidated immediately.
    expect((await call(origin, 'GET', '/auth/session', oldToken)).status).toBe(401);
    expect((await call(origin, 'GET', '/auth/session', newToken)).status).toBe(200);

    // Verify RBAC enforcement across roles.
    const reception = (await call(origin, 'POST', '/auth/login', undefined, {
      email: 'reception@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;
    const lab = (await call(origin, 'POST', '/auth/login', undefined, {
      email: 'lab@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;
    const pharm = (await call(origin, 'POST', '/auth/login', undefined, {
      email: 'pharmacist@alpha.test',
      password: process.env.DEMO_PASSWORD,
      branchCode: 'A1',
    })).body.token as string;

    expect((await call(origin, 'GET', '/admin/security-audit', reception)).status).toBe(403);
    expect((await call(origin, 'GET', '/audit', lab)).status).toBe(403);
    expect((await call(origin, 'GET', '/audit', pharm)).status).toBe(403);
    expect((await call(origin, 'POST', '/admin/modules/LAB', reception, { enabled: false, expected_version: 0 }, { 'Idempotency-Key': randomUUID() })).status).toBe(403);

    // Security audit log contains LOGIN_SUCCESS, SESSION_REFRESHED, RBAC_DENIED and is immutable.
    const secAudit = await call(origin, 'GET', '/admin/security-audit', newToken);
    expect(secAudit.status).toBe(200);
    const types = (secAudit.body as { event_type: string }[]).map(e => e.event_type);
    expect(types).toContain('LOGIN_SUCCESS');
    expect(types).toContain('SESSION_REFRESHED');
    expect(types).toContain('RBAC_DENIED');

    await expect(runtime.query("UPDATE security_audit_event SET event_type='TAMPERED'")).rejects.toMatchObject({ code: '42501' });
    await expect(runtime.query('DELETE FROM security_audit_event')).rejects.toMatchObject({ code: '42501' });

    // Force session expiry in DB and confirm 401.
    await adminPool.query("UPDATE staff_session SET expires_at = now() - interval '1 minute' WHERE user_id = (SELECT id FROM staff_user WHERE email='reception@alpha.test')");
    expect((await call(origin, 'GET', '/context', reception)).status).toBe(401);
  });
});
