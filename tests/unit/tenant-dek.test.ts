import { afterAll, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import * as dek from '../../src/apps/api/dek';

vi.stubEnv('TENANT_KEK_MASTER', 'unit-test-master-key-not-a-production-secret');

const TENANT_A = '10000000-0000-4000-8000-000000000001';
const TENANT_B = '20000000-0000-4000-8000-000000000001';

describe('per-tenant DEK envelope encryption', () => {
  afterAll(() => vi.unstubAllEnvs());

  it('wraps and unwraps a tenant DEK with the master KEK', () => {
    const wrapped = dek.wrapTenantDek(TENANT_A);
    expect(wrapped.encryptedDek).toMatch(/^v1\./);
    expect(Buffer.from(dek.unwrapTenantDek(TENANT_A, wrapped.encryptedDek)).equals(wrapped.dek)).toBe(true);
  });

  it('binds wrapped DEKs and PHI envelopes to their tenant', () => {
    const { dek: key } = dek.wrapTenantDek(TENANT_A, randomBytes(32));
    const sealed = dek.sealPhi(key, TENANT_A, { result_text: 'Synthetic PHI' });
    expect(JSON.stringify(sealed)).not.toContain('Synthetic PHI');
    expect(dek.openPhi<{ result_text: string }>(key, TENANT_A, sealed).result_text).toBe('Synthetic PHI');
    expect(() => dek.openPhi(key, TENANT_B, sealed)).toThrow();
    expect(() => dek.unwrapTenantDek(TENANT_B, dek.wrapTenantDek(TENANT_A).encryptedDek)).toThrow();
  });
});
