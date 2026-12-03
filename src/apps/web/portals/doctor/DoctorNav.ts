import type { PortalNavItem } from '../../shared/PortalShell';

export const DOCTOR_DEFAULT_EMAIL = 'doctor@alpha.test';

export const DOCTOR_NAV: PortalNavItem[] = [
  { href: '/doctor', label: 'OPD Queue' },
  { href: '/doctor/consult', label: 'Consultation' },
  { href: '/doctor/lab-review', label: 'Lab Review', module: 'LAB' },
  { href: '/doctor/ipd', label: 'IPD Rounds', module: 'IPD' },
];
