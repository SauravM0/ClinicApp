import type { PortalNavItem } from '../../shared/PortalShell';

export const RECEPTION_DEFAULT_EMAIL = 'reception@alpha.test';

export const RECEPTION_NAV: PortalNavItem[] = [
  { href: '/reception', label: 'Overview' },
  { href: '/reception/patients', label: 'Patients' },
  { href: '/reception/appointments', label: 'Appointments' },
  { href: '/reception/queue', label: 'OPD Queue' },
  { href: '/reception/billing', label: 'Billing & Claims' },
  { href: '/reception/ipd', label: 'IPD Desk', module: 'IPD' },
];

export function formatIstDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(ms));
}

export function todayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function toIsoOffset(localDateTime: string): string {
  const ms = Date.parse(localDateTime);
  if (!Number.isFinite(ms)) throw new Error('Enter a valid date and time.');
  return new Date(ms).toISOString();
}
