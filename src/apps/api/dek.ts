import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';

export interface WrappedDek {
  dek: Buffer;
  encryptedDek: string;
}

export interface PhiEnvelope {
  phi: string;
}

const V1 = 'v1';
const V2 = 'v2';

function readMasterKey(envName: 'TENANT_KEK_MASTER' | 'TENANT_KEK_PREVIOUS'): Buffer | null {
  const configured = process.env[envName];
  if (!configured || configured.length < 16) return null;
  return createHash('sha256').update(configured).digest();
}

function masterKey(): Buffer {
  const key = readMasterKey('TENANT_KEK_MASTER');
  if (!key) {
    throw new Error('TENANT_KEK_MASTER is required for tenant DEK custody');
  }
  return key;
}

export function phiAad(tenantId: string, table: string, rowId: string, field: string, keyVersion = 1): string {
  return `${tenantId}:${table}:${rowId}:${field}:${keyVersion}`;
}

function parseEnvelope(value: string): { keyVersion: number; iv: Buffer; tag: Buffer; ciphertext: Buffer } {
  const parts = value.split('.');
  let keyVersion = 1;
  let offset: number;
  if (parts.length === 4 && parts[0] === V1) {
    offset = 1;
  } else if (parts.length === 5 && parts[0] === V2) {
    const parsedVersion = Number(parts[1]);
    if (!Number.isInteger(parsedVersion) || parsedVersion <= 0 || String(parsedVersion) !== parts[1]) {
      throw new Error('Unsupported encrypted envelope');
    }
    keyVersion = parsedVersion;
    offset = 2;
  } else {
    throw new Error('Unsupported encrypted envelope');
  }
  const iv = Buffer.from(parts[offset]!, 'base64url');
  const tag = Buffer.from(parts[offset + 1]!, 'base64url');
  const ciphertext = Buffer.from(parts[offset + 2]!, 'base64url');
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) throw new Error('Invalid encrypted envelope');
  return { keyVersion, iv, tag, ciphertext };
}

function seal(key: Buffer, aad: string, plaintext: Buffer, keyVersion?: number): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag().toString('base64url');
  if (keyVersion !== undefined) {
    if (!Number.isInteger(keyVersion) || keyVersion <= 0) throw new Error('Invalid key version');
    return `${V2}.${keyVersion}.${iv.toString('base64url')}.${tag}.${encrypted.toString('base64url')}`;
  }
  return `${V1}.${iv.toString('base64url')}.${tag}.${encrypted.toString('base64url')}`;
}

function open(key: Buffer, aad: string, envelope: string): Buffer {
  const { iv, tag, ciphertext } = parseEnvelope(envelope);
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function envelopeKeyVersion(envelope: string): number {
  return parseEnvelope(envelope).keyVersion;
}

export function wrapTenantDek(tenantId: string, dek: Buffer = randomBytes(32)): WrappedDek {
  if (dek.length !== 32) throw new Error('Tenant DEK must be 32 bytes');
  return { dek, encryptedDek: seal(masterKey(), tenantId, dek) };
}

export function unwrapTenantDek(tenantId: string, encryptedDek: string): Buffer {
  const primary = masterKey();
  let dek: Buffer;
  try {
    dek = open(primary, tenantId, encryptedDek);
  } catch (err) {
    const previous = readMasterKey('TENANT_KEK_PREVIOUS');
    if (!previous) throw err;
    dek = open(previous, tenantId, encryptedDek);
  }
  if (dek.length !== 32) throw new Error('Invalid tenant DEK');
  return dek;
}

export function encryptPhi(
  dek: Buffer,
  tenantId: string,
  plaintext: string,
  aad: string = tenantId,
  keyVersion?: number,
): string {
  if (dek.length !== 32) throw new Error('Tenant DEK must be 32 bytes');
  return seal(dek, aad, Buffer.from(plaintext, 'utf8'), keyVersion);
}

export function decryptPhi(dek: Buffer, tenantId: string, envelope: string, aad: string = tenantId): string {
  if (dek.length !== 32) throw new Error('Tenant DEK must be 32 bytes');
  return open(dek, aad, envelope).toString('utf8');
}

export function sealPhi(
  dek: Buffer,
  tenantId: string,
  value: unknown,
  aad: string = tenantId,
  keyVersion?: number,
): PhiEnvelope {
  return { phi: encryptPhi(dek, tenantId, JSON.stringify(value), aad, keyVersion) };
}

export function openPhi<T>(dek: Buffer, tenantId: string, value: unknown, strict?: boolean, aad?: string): T;
export function openPhi<T>(dek: Buffer, tenantId: string, value: unknown, aad?: string, strict?: boolean): T;
export function openPhi<T>(
  dek: Buffer,
  tenantId: string,
  value: unknown,
  arg4?: boolean | string,
  arg5?: string | boolean,
): T {
  const strict = typeof arg4 === 'boolean' ? arg4 : typeof arg5 === 'boolean' ? arg5 : false;
  const aad = typeof arg4 === 'string' ? arg4 : typeof arg5 === 'string' ? arg5 : tenantId;
  if (typeof value !== 'object' || value === null || !('phi' in value)) {
    if (strict) throw new Error('Missing PHI envelope');
    return value as T;
  }
  const envelope = (value as PhiEnvelope).phi;
  if (typeof envelope !== 'string') throw new Error('Invalid PHI envelope');
  return JSON.parse(decryptPhi(dek, tenantId, envelope, aad)) as T;
}

export function hmacBlindIndex(dek: Buffer, tenantId: string, field: string, value: string): string {
  if (dek.length !== 32) throw new Error('Tenant DEK must be 32 bytes');
  const subkey = hkdfSync(
    'sha256',
    dek,
    Buffer.from(tenantId, 'utf8'),
    Buffer.from(`clinic-blind-index:${field}`, 'utf8'),
    32,
  );
  return createHmac('sha256', Buffer.from(subkey)).update(value, 'utf8').digest('hex');
}
