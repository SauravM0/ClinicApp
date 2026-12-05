import type { PortalNavItem } from '../../shared/PortalShell';

export const ADMIN_DEFAULT_EMAIL = 'admin@alpha.test';

export const ADMIN_NAV: PortalNavItem[] = [
  { href: '/admin', label: 'Command Hub' },
  { href: '/admin/modules', label: 'Branch Modules' },
  { href: '/admin/clinic', label: 'Staff & Clinic' },
  { href: '/admin/audit', label: 'Activity Audit' },
  { href: '/admin/overview', label: 'Department Overview' },
];
