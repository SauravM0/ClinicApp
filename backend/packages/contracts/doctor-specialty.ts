import { z } from 'zod';

const specialtyCode = z.string().regex(/^[A-Z][A-Z0-9_]{1,47}$/);

export const doctorSpecialtyFilter = z.object({ specialty_code: specialtyCode.optional() });

export const doctorSpecialtyAssignment = z.strictObject({
  specialties: z.array(z.strictObject({
    code: specialtyCode,
    is_primary: z.boolean(),
  })).max(20),
}).refine(value => {
  const codes = value.specialties.map(specialty => specialty.code);
  return new Set(codes).size === codes.length;
}, { message: 'A specialty may be assigned only once', path: ['specialties'] })
  .refine(value => value.specialties.length === 0 || value.specialties.filter(specialty => specialty.is_primary).length === 1,
    { message: 'Exactly one primary specialty is required when specialties are assigned', path: ['specialties'] });
