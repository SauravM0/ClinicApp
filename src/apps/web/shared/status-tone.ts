export type StatusTone = 'ok' | 'warn' | 'danger' | 'neutral';

const OK_STATES = new Set([
  'VERIFIED',
  'PAID',
  'AVAILABLE',
  'ENABLED',
  'SELLABLE',
  'APPROVED',
  'GIVEN',
  'CLEARED',
  'COMPLETED',
  'ACKNOWLEDGED',
  'SETTLED',
  'ON_TRACK',
  'OK',
  'CONFIGURED',
  'NORMAL',
]);

const WARN_STATES = new Set([
  'WARNING',
  'LOW',
  'HIGH',
  'IN_CONSULT',
  'WAITING_DOCTOR',
  'CLEANING',
  'DRAFT',
  'RESULT_DRAFT',
  'PARTIALLY_PAID',
  'PARTIAL',
  'QUERY',
  'CLINICALLY_DISCHARGED',
  'PROVISIONAL',
  'PREAUTH_APPROVED',
  'IN_PROCESS',
  'SAMPLE_COLLECTED',
  'SUBMITTED',
]);

const DANGER_STATES = new Set([
  'CRITICAL',
  'CRITICAL_LOW',
  'CRITICAL_HIGH',
  'BREACHED',
  'QUARANTINED',
  'DISABLED',
  'REJECTED',
  'VOIDED',
  'CANCELLED',
  'NO_SHOW',
  'OPEN',
  'UNREACHABLE',
  'DEGRADED',
]);

export function statusTone(raw: string): StatusTone {
  const key = raw.trim().toUpperCase().replace(/\s+/g, '_');
  if (!key) return 'neutral';
  if (OK_STATES.has(key)) return 'ok';
  if (WARN_STATES.has(key)) return 'warn';
  if (DANGER_STATES.has(key)) return 'danger';
  return 'neutral';
}
