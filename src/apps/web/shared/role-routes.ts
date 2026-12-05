export type PortalId = 'doctor' | 'lab' | 'reception' | 'medical' | 'admin';

const ROLE_ROUTES: Record<string, string> = {
  doctor: '/doctor',
  lab_tech: '/lab',
  reception: '/reception',
  billing: '/reception/billing',
  nurse: '/reception/ipd',
  pharmacist: '/medical',
  admin: '/admin',
};

const PORTAL_ROLES: Record<PortalId, readonly string[]> = {
  doctor: ['doctor', 'admin'],
  lab: ['lab_tech', 'admin'],
  reception: ['reception', 'billing', 'nurse', 'admin'],
  medical: ['pharmacist', 'admin'],
  admin: ['admin'],
};

export function landingRouteForRole(role: string): string {
  return ROLE_ROUTES[role] ?? '/reception';
}

export function canAccessPortal(role: string, portal: PortalId): boolean {
  return PORTAL_ROLES[portal].includes(role);
}
