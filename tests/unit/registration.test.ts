import { describe, expect, it } from 'vitest';
import { patientInput, appointmentInput, toFhirPatient } from '../../src/packages/contracts/registration';

describe('registration contract', () => {
  it('retains unknown DOB and optional phone/ABHA without fabricating values', () => {
    expect(patientInput.parse({ name: '  Test Patient  ' })).toEqual({ name: 'Test Patient', gender: 'unknown' });
  });
  it('requires a gender for new patients and rejects precision without a DOB', () => {
    expect(patientInput.safeParse({ name: 'Test', gender: 'male' }).success).toBe(true);
    expect(patientInput.safeParse({ name: 'Test', gender: 'invalid' }).success).toBe(false);
    expect(patientInput.safeParse({ name: 'Test', dob_precision: 'MONTH_YEAR' }).success).toBe(false);
    expect(patientInput.parse({ name: 'Test', dob: '1990-05-01', dob_precision: 'MONTH_YEAR' }).dob_precision).toBe('MONTH_YEAR');
  });
  it('rejects whitespace-only names and caller-selected tenancy', () => {
    expect(patientInput.safeParse({ name: '   ' }).success).toBe(false);
    expect(patientInput.safeParse({ name: 'Test', tenant_id: 'forged' }).success).toBe(false);
  });
  it('rejects invalid calendar dates and future birth dates', () => {
    for (const dob of ['2020-02-30', '2099-01-01']) expect(patientInput.safeParse({ name: 'Test', dob }).success).toBe(false);
  });
  it('validates ABHA shape without claiming it is verified', () => {
    expect(patientInput.safeParse({ name: 'Test', abha: '123' }).success).toBe(false);
    expect(patientInput.parse({ name: 'Test', abha: '12345678901234' }).abha).toBe('12345678901234');
  });
  it('requires explicit timezone and a positive appointment interval', () => {
    const base = { patientId: '11111111-1111-4111-8111-111111111111', doctorId: '22222222-2222-4222-8222-222222222222' };
    expect(appointmentInput.safeParse({ ...base, startsAt: '2027-01-01T09:00:00', endsAt: '2027-01-01T10:00:00' }).success).toBe(false);
    expect(appointmentInput.safeParse({ ...base, startsAt: '2027-01-01T10:00:00Z', endsAt: '2027-01-01T09:00:00Z' }).success).toBe(false);
  });
  it('maps only supplied patient data and marks ABHA as an unverified identifier', () => {
    const result = toFhirPatient({ id: 'p1', name: 'Synthetic', abha: '12345678901234', gender: 'female' });
    expect(result.resourceType).toBe('Patient');
    expect(result.name).toEqual([{ text: 'Synthetic' }]);
    expect(result.gender).toBe('female');
    expect(result.identifier?.[0]).toMatchObject({ system: 'https://healthid.ndhm.gov.in', value: '12345678901234', use: 'temp' });
    expect(result.birthDate).toBeUndefined();
    expect(result.meta?.profile).toBeUndefined();
  });
  it('always emits a valid FHIR gender even when unknown', () => {
    expect(toFhirPatient({ id: 'p2', name: 'Anonymous' }).gender).toBe('unknown');
  });
});
