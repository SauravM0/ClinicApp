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
]);

const WARN_STATES = new Set([
  'WARNING',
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
