import type { PortalNavItem } from '../../shared/PortalShell';

export const MEDICAL_DEFAULT_EMAIL = 'pharmacist@alpha.test';
export const MEDICAL_CAPTION = 'PHARMACY';

export const MEDICAL_NAV: PortalNavItem[] = [
  { href: '/medical', label: 'Overview' },
  { href: '/medical/dispense', label: 'FEFO Dispense', module: 'PHARMACY' },
  { href: '/medical/inventory', label: 'Inventory & Receipt', module: 'PHARMACY' },
  { href: '/medical/returns', label: 'Returns QA', module: 'PHARMACY' },
  { href: '/medical/ward-stock', label: 'IPD Ward Stock', module: 'IPD' },
  { href: '/medical/schedule-h1', label: 'Schedule H1', module: 'PHARMACY' },
];

export function isPharmacyOperator(role: string | undefined): boolean {
  return role === 'pharmacist' || role === 'admin';
}

export function istTodayDate(): string {
  return new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
}

export function shortIsoDate(value: string): string {
  return value.slice(0, 10);
}

export function formatIstTimestamp(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  return new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
}
