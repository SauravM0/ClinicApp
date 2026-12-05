import { z } from 'zod';
import type { Patient } from '@medplum/fhirtypes';

const birthDate = z.iso.date().refine(v => v <= new Date().toISOString().slice(0, 10), 'Birth date cannot be in the future');
export const genderInput = z.enum(['male', 'female', 'other', 'unknown']);
export const dobPrecisionInput = z.enum(['EXACT', 'MONTH_YEAR', 'ESTIMATED_YEAR']);
export const patientInput = z.strictObject({
  name: z.string().trim().min(1).max(160),
  dob: birthDate.optional(), phone: z.string().regex(/^\+?[0-9]{10,15}$/).optional(),
  abha: z.string().regex(/^[0-9]{14}$/, 'Use 14 digits; verification is not performed').optional(),
  temporary: z.boolean().optional(),
  gender: genderInput.default('unknown'),
  dob_precision: dobPrecisionInput.optional(),
}).refine(v => v.dob || v.dob_precision === undefined, { message: 'dob_precision requires a date of birth', path: ['dob_precision'] });
export const patientUpdateInput = z.strictObject({
  name: z.string().trim().min(1).max(160).optional(),
  dob: birthDate.nullable().optional(),
  dob_precision: dobPrecisionInput.nullable().optional(),
  gender: genderInput.optional(),
  phone: z.string().regex(/^\+?[0-9]{10,15}$/).nullable().optional(),
  abha: z.string().regex(/^[0-9]{14}$/, 'Use 14 digits; verification is not performed').nullable().optional(),
}).refine(v => !(v.dob === null && v.dob_precision !== undefined && v.dob_precision !== null), {
  message: 'Clearing dob requires clearing dob_precision',
  path: ['dob_precision'],
});
export const patientSearch = z.strictObject({ q: z.string().trim().max(80).optional() });
export const appointmentInput = z.strictObject({
  patientId: z.uuid(), doctorId: z.uuid(),
  startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }),
}).refine(v => Date.parse(v.endsAt) > Date.parse(v.startsAt), 'End must be after start');
export const rescheduleAppointmentInput = z.strictObject({
  doctorId: z.uuid().optional(),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
}).refine(v => Date.parse(v.endsAt) > Date.parse(v.startsAt), 'End must be after start');

export function toFhirPatient(input: { id: string; name: string; dob?: string | null; phone?: string | null; abha?: string | null; gender?: string | null }): Patient {
  return { resourceType: 'Patient', id: input.id, name: [{ text: input.name }],
    gender: (input.gender ?? 'unknown') as Patient['gender'],
    ...(input.dob ? { birthDate: input.dob } : {}),
    ...(input.phone ? { telecom: [{ system: 'phone' as const, value: input.phone }] } : {}),
    ...(input.abha ? { identifier: [{ system: 'https://healthid.ndhm.gov.in', value: input.abha, use: 'temp' as const }] } : {}),
  };
}
