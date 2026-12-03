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

export function landingRouteForRole(role: string): string {
  return ROLE_ROUTES[role] ?? '/reception';
}
