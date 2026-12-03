import { describe, expect, it } from 'vitest';
import { landingRouteForRole } from '../../src/apps/web/shared/role-routes';

describe('role landing routes', () => {
  it('routes every seeded staff role to its dedicated portal page', () => {
    expect(landingRouteForRole('doctor')).toBe('/doctor');
    expect(landingRouteForRole('lab_tech')).toBe('/lab');
    expect(landingRouteForRole('reception')).toBe('/reception');
    expect(landingRouteForRole('billing')).toBe('/reception/billing');
    expect(landingRouteForRole('nurse')).toBe('/reception/ipd');
    expect(landingRouteForRole('pharmacist')).toBe('/medical');
    expect(landingRouteForRole('admin')).toBe('/admin');
  });

  it('falls back safely to reception for unknown roles', () => {
    expect(landingRouteForRole('unknown')).toBe('/reception');
    expect(landingRouteForRole('')).toBe('/reception');
  });
});
