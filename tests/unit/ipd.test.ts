import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { bedStayTaxRuleCode, calculateBillableDays, calculateConsolidatedStayDays } from '../../src/packages/contracts/ipd';
import {
  decryptPhi,
  encryptPhi,
  hmacBlindIndex,
  openPhi,
  phiAad,
  sealPhi,
  unwrapTenantDek,
  wrapTenantDek,
} from '../../src/apps/api/dek';
import { buildAbdmBundle } from '../../src/packages/contracts/abdm';

const TENANT_A = '10000000-0000-4000-8000-000000000001';
const TENANT_B = '20000000-0000-4000-8000-000000000001';

describe('IPD billable days and GST tax rule classification', () => {
  it('calculates IST midnight-cutoff billable days and rejects invalid timestamps', () => {
    // Same IST calendar day (minimum 1 billable day).
    expect(calculateBillableDays('2026-04-01T08:00:00+05:30', '2026-04-01T23:55:00+05:30')).toBe(1);
    expect(calculateBillableDays('2026-04-01T10:00:00+05:30', '2026-04-01T10:00:00+05:30')).toBe(1);

    // Crossing 1 IST midnight (UTC 18:20 -> 18:40 is 23:50 IST -> 00:10 IST next day).
    expect(calculateBillableDays('2026-04-01T23:50:00+05:30', '2026-04-02T00:10:00+05:30')).toBe(1);
    expect(calculateBillableDays('2026-04-01T18:20:00Z', '2026-04-01T18:40:00Z')).toBe(1);

    // Multi-day stays across 2 and 4 IST midnights.
    expect(calculateBillableDays('2026-04-01T23:50:00+05:30', '2026-04-03T00:10:00+05:30')).toBe(2);
    expect(calculateBillableDays('2026-04-01T10:00:00+05:30', '2026-04-05T14:00:00+05:30')).toBe(4);

    // Invalid or reversed timestamps throw.
    expect(() => calculateBillableDays('invalid-date', '2026-04-01T10:00:00+05:30')).toThrow('Invalid bed stay timestamps');
    expect(() => calculateBillableDays('2026-04-01T10:00:00+05:30', 'invalid-date')).toThrow('Invalid bed stay timestamps');
    expect(() => calculateBillableDays('2026-04-02T10:00:00+05:30', '2026-04-01T10:00:00+05:30')).toThrow('Invalid bed stay timestamps');
  });

  it('maps ICU/CCU/NICU and >5000 INR non-ICU tariffs to the expected GST rule code', () => {
    for (const criticalWard of ['ICU', 'CCU', 'NICU']) {
      expect(bedStayTaxRuleCode(criticalWard, 0)).toBe('IPD_ROOM_ICU');
      expect(bedStayTaxRuleCode(criticalWard, 500_000)).toBe('IPD_ROOM_ICU');
      expect(bedStayTaxRuleCode(criticalWard, 1_200_000)).toBe('IPD_ROOM_ICU');
    }

    for (const nonIcuWard of ['GENERAL', 'SEMI_PRIVATE', 'PRIVATE', 'DELUXE', 'ISOLATION', 'DAYCARE']) {
      expect(bedStayTaxRuleCode(nonIcuWard, 250_000)).toBe('IPD_ROOM_NON_ICU_EXEMPT');
      expect(bedStayTaxRuleCode(nonIcuWard, 500_000)).toBe('IPD_ROOM_NON_ICU_EXEMPT');
      expect(bedStayTaxRuleCode(nonIcuWard, 500_001)).toBe('IPD_ROOM_NON_ICU_5');
    }
    expect(bedStayTaxRuleCode('DELUXE', 650_000)).toBe('IPD_ROOM_NON_ICU_5');

    expect(() => bedStayTaxRuleCode('GENERAL', -1)).toThrow('Daily tariff must be a non-negative integer in paise');
    expect(() => bedStayTaxRuleCode('GENERAL', 100.5)).toThrow('Daily tariff must be a non-negative integer in paise');
  });

  it('bills a same-IST-day bed transfer once using the highest tariff stay', () => {
    const days = calculateConsolidatedStayDays([
      { id: 'general', daily_tariff_paise: 250_000, started_at: '2026-04-01T09:00:00+05:30', ended_at: '2026-04-01T13:00:00+05:30' },
      { id: 'icu', daily_tariff_paise: 1_200_000, started_at: '2026-04-01T13:00:00+05:30', ended_at: '2026-04-01T20:00:00+05:30' },
    ]);
    expect([...days]).toEqual([['general', 0], ['icu', 1]]);
  });

  it('consolidates a multi-day stay without double counting transfer dates', () => {
    const days = calculateConsolidatedStayDays([
      { id: 'first', daily_tariff_paise: 650_000, started_at: '2026-04-01T10:00:00+05:30', ended_at: '2026-04-02T12:00:00+05:30' },
      { id: 'second', daily_tariff_paise: 250_000, started_at: '2026-04-02T12:00:00+05:30', ended_at: '2026-04-04T12:00:00+05:30' },
    ]);
    expect([...days]).toEqual([['first', 1], ['second', 2]]);
    expect([...days.values()].reduce((sum, value) => sum + value, 0)).toBe(3);
  });
});

describe('Tenant DEK rotation, AAD binding, blind indexes, and AES-GCM uniqueness', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('supports KEK rotation via TENANT_KEK_PREVIOUS fallback unwrap', () => {
    const oldKek = 'unit-test-old-kek-secret-key-01';
    const newKek = 'unit-test-new-kek-secret-key-02';
    vi.stubEnv('TENANT_KEK_MASTER', oldKek);
    const wrappedOld = wrapTenantDek(TENANT_A);

    vi.stubEnv('TENANT_KEK_MASTER', newKek);
    vi.stubEnv('TENANT_KEK_PREVIOUS', '');
    expect(() => unwrapTenantDek(TENANT_A, wrappedOld.encryptedDek)).toThrow();

    vi.stubEnv('TENANT_KEK_PREVIOUS', oldKek);
    const unwrappedOld = unwrapTenantDek(TENANT_A, wrappedOld.encryptedDek);
    expect(Buffer.from(unwrappedOld).equals(wrappedOld.dek)).toBe(true);

    const wrappedNew = wrapTenantDek(TENANT_A);
    expect(Buffer.from(unwrapTenantDek(TENANT_A, wrappedNew.encryptedDek)).equals(wrappedNew.dek)).toBe(true);
  });

  it('rejects phiAad mismatches on decryptPhi and openPhi', () => {
    const dek = randomBytes(32);
    const rowId = '30000000-0000-4000-8000-000000000001';
    const aad = phiAad(TENANT_A, 'patient', rowId, 'phone', 1);
    const cipher = encryptPhi(dek, TENANT_A, '+919876543210', aad, 1);

    expect(cipher).toMatch(/^v2\.1\./);
    expect(decryptPhi(dek, TENANT_A, cipher, aad)).toBe('+919876543210');
    expect(() => decryptPhi(dek, TENANT_A, cipher, phiAad(TENANT_A, 'patient', rowId, 'abha', 1))).toThrow();
    expect(() => decryptPhi(dek, TENANT_A, cipher, phiAad(TENANT_A, 'patient', '30000000-0000-4000-8000-000000000002', 'phone', 1))).toThrow();
    expect(() => decryptPhi(dek, TENANT_A, cipher, phiAad(TENANT_B, 'patient', rowId, 'phone', 1))).toThrow();
    expect(() => decryptPhi(dek, TENANT_A, cipher, phiAad(TENANT_A, 'patient', rowId, 'phone', 2))).toThrow();

    const summaryAad = phiAad(TENANT_A, 'admission', rowId, 'discharge_summary', 2);
    const sealed = sealPhi(dek, TENANT_A, { final_diagnosis: 'Viral fever' }, summaryAad, 2);
    expect(sealed.phi).toMatch(/^v2\.2\./);
    expect(openPhi<{ final_diagnosis: string }>(dek, TENANT_A, sealed, true, summaryAad).final_diagnosis).toBe('Viral fever');
    expect(() => openPhi(dek, TENANT_A, sealed, true, phiAad(TENANT_B, 'admission', rowId, 'discharge_summary', 2))).toThrow();
    expect(() => openPhi(dek, TENANT_A, { final_diagnosis: 'Unsealed' }, true, summaryAad)).toThrow('Missing PHI envelope');
  });

  it('computes deterministic tenant-separated hmacBlindIndex and unique AES-256-GCM ciphertexts', () => {
    const dek = randomBytes(32);
    const otherDek = randomBytes(32);
    const h1 = hmacBlindIndex(dek, TENANT_A, 'phone', '9876543210');
    const h2 = hmacBlindIndex(dek, TENANT_A, 'phone', '9876543210');
    const hOtherTenant = hmacBlindIndex(dek, TENANT_B, 'phone', '9876543210');
    const hOtherField = hmacBlindIndex(dek, TENANT_A, 'abha', '9876543210');
    const hOtherDek = hmacBlindIndex(otherDek, TENANT_A, 'phone', '9876543210');

    expect(h1).toMatch(/^[a-f0-9]{64}$/);
    expect(h1).toBe(h2);
    expect(hOtherTenant).not.toBe(h1);
    expect(hOtherField).not.toBe(h1);
    expect(hOtherDek).not.toBe(h1);

    const aad = phiAad(TENANT_A, 'patient', '30000000-0000-4000-8000-000000000001', 'phone', 1);
    const c1 = encryptPhi(dek, TENANT_A, '9876543210', aad, 1);
    const c2 = encryptPhi(dek, TENANT_A, '9876543210', aad, 1);
    expect(c1).not.toBe(c2);
    expect(decryptPhi(dek, TENANT_A, c1, aad)).toBe('9876543210');
    expect(decryptPhi(dek, TENANT_A, c2, aad)).toBe('9876543210');
  });
});

describe('ABDM FHIR bundle empty-medication and dosage omission (S2C3-BUG-04)', () => {
  const baseInput = {
    tenantCode: 'ALPHA',
    patientId: '10000000-0000-4000-8000-000000000010',
    visitId: '10000000-0000-4000-8000-000000000020',
    careContextId: 'ctx-1',
    consentArtefactId: 'consent-1',
    language: 'en' as const,
    assessment: 'Synthetic clinical assessment',
  };

  it('omits MedicationRequest entries and Medications section when medications are undefined or empty', () => {
    for (const medications of [undefined, []]) {
      const result = buildAbdmBundle({ ...baseInput, medications });
      const medEntries = result.bundle.entry.filter(
        entry => (entry.resource as { resourceType?: string }).resourceType === 'MedicationRequest',
      );
      expect(medEntries).toHaveLength(0);

      const docBundles = result.bundle.entry.filter(
        entry => (entry.resource as { resourceType?: string; type?: string }).resourceType === 'Bundle',
      );
      expect(docBundles).toHaveLength(2);
      for (const doc of docBundles) {
        const composition = (doc.resource as { entry: { resource: { section: { title: string }[] } }[] }).entry[0]!.resource;
        expect(composition.section.some(s => s.title === 'Medications')).toBe(false);
      }
    }
  });

  it('omits dosageInstruction when dose/frequency/duration/route/instructions are omitted', () => {
    const result = buildAbdmBundle({
      ...baseInput,
      medications: [
        { display_name: 'Synthetic Vitamin D' },
        { display_name: 'Synthetic Paracetamol', dose: '500 mg' },
      ],
    });
    const medEntries = result.bundle.entry
      .map(entry => entry.resource as { resourceType?: string; medicationCodeableConcept?: { text: string }; dosageInstruction?: unknown[] })
      .filter(resource => resource.resourceType === 'MedicationRequest');

    expect(medEntries).toHaveLength(2);
    expect(medEntries[0]).not.toHaveProperty('dosageInstruction');
    expect(medEntries[1]!.dosageInstruction).toEqual([{ text: '500 mg' }]);
    expect(JSON.stringify(medEntries)).not.toContain('undefined');
  });
});
