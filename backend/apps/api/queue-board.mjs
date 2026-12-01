import { createHmac, timingSafeEqual } from 'node:crypto';

const allowedRoles = new Set(['super_admin', 'clinic_admin', 'admin', 'doctor', 'reception', 'nurse', 'lab_tech', 'pharmacist', 'billing', 'rmo']);

export function publicQueueEvent(row) {
  const state = String(row.state ?? '');
  const coarseState = state === 'IN_CONSULT' ? 'ACTIVE'
    : state === 'COMPLETED' ? 'DONE'
      : state === 'NO_SHOW' ? 'CLOSED'
        : 'WAITING';
  const station = state === 'IN_CONSULT' ? 'IN_CONSULT' : state === 'WAITING_DOCTOR' ? 'WAITING_DOCTOR' : 'RECEPTION';
  return {
    type: 'queue.token.updated',
    token: { token_number: String(row.token_no ?? ''), station, coarse_state: coarseState },
  };
}

export function signBoardTicket(claims, secret) {
  validateClaims(claims);
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('Queue ticket secret must contain at least 32 characters');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyBoardTicket(token, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || token.length > 2048 || typeof secret !== 'string' || secret.length < 32) throw new Error('Invalid queue ticket');
  const parts = token.split('.');
  if (parts.length !== 2) throw new Error('Invalid queue ticket');
  const expected = createHmac('sha256', secret).update(parts[0]).digest();
  let supplied;
  try { supplied = Buffer.from(parts[1], 'base64url'); } catch { throw new Error('Invalid queue ticket'); }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new Error('Invalid queue ticket signature');
  let claims;
  try { claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch { throw new Error('Invalid queue ticket claims'); }
  validateClaims(claims);
  if (claims.exp <= nowSeconds) throw new Error('Queue ticket expired');
  return claims;
}

function validateClaims(claims) {
  if (!claims || typeof claims !== 'object'
    || !['tenant_id', 'branch_id', 'user_id', 'jti'].every(key => typeof claims[key] === 'string' && claims[key].length > 0)
    || typeof claims.role !== 'string' || !allowedRoles.has(claims.role)
    || !Number.isInteger(claims.exp)) throw new Error('Invalid queue ticket claims');
}
