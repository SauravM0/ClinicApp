import { z } from 'zod';

export const WARD_TYPES = [
  'GENERAL',
  'SEMI_PRIVATE',
  'PRIVATE',
  'DELUXE',
  'ICU',
  'CCU',
  'NICU',
  'ISOLATION',
  'DAYCARE',
] as const;

export type WardType = (typeof WARD_TYPES)[number];

export const admitInput = z.strictObject({
  patient_id: z.uuid(),
  doctor_id: z.uuid(),
  bed_id: z.uuid(),
  visit_id: z.uuid().optional(),
  admission_reason: z.string().trim().min(1).max(500),
  is_mlc: z.boolean().default(false),
});

export const transferBedInput = z.strictObject({
  target_bed_id: z.uuid(),
  expected_version: z.number().int().min(1),
  transferred_at: z.iso.datetime({ offset: true }).optional(),
  reason: z.string().trim().min(1).max(300).optional(),
});

export const marInput = z.strictObject({
  medication_name: z.string().trim().min(1).max(200),
  dose: z.string().trim().min(1).max(100),
  route: z.string().trim().min(1).max(50),
  scheduled_at: z.iso.datetime({ offset: true }),
  notes: z.string().trim().max(500).optional(),
});

export const marUpdateInput = z.strictObject({
  status: z.enum(['GIVEN', 'HELD', 'REFUSED']),
  administered_at: z.iso.datetime({ offset: true }).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const clinicalDischargeInput = z.strictObject({
  expected_version: z.number().int().min(1),
  discharge_summary: z.strictObject({
    final_diagnosis: z.string().trim().min(1).max(1000),
    hospital_course: z.string().trim().min(1).max(5000),
    discharge_advice: z.string().trim().min(1).max(2000),
    follow_up_date: z.iso.date().optional(),
  }),
});

export const ipdBillInput = z.strictObject({
  mode: z.enum(['PROVISIONAL', 'FINAL']).default('PROVISIONAL'),
  ended_at: z.iso.datetime({ offset: true }).optional(),
  extra_lines: z.array(z.strictObject({
    code: z.string().trim().min(1).max(40),
    quantity: z.number().int().min(1).max(1000),
  })).max(50).default([]),
  packages: z.array(z.strictObject({
    code: z.string().trim().min(1).max(40),
    quantity: z.number().int().min(1).max(20),
  })).max(10).default([]),
});

export const bedCleanInput = z.strictObject({
  target_status: z.enum(['AVAILABLE', 'MAINTENANCE']).default('AVAILABLE'),
  expected_version: z.number().int().min(1).optional(),
});

export const wardIndentInput = z.strictObject({
  sku: z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_-]+$/),
  quantity: z.number().int().positive().max(9999),
});
export const wardIndentReturnInput = z.strictObject({
  quantity: z.number().int().positive().max(9999),
});
export const wardIndentClearInput = z.strictObject({});

export type AdmitRequest = z.infer<typeof admitInput>;
export type TransferBedRequest = z.infer<typeof transferBedInput>;
export type MarCreateRequest = z.infer<typeof marInput>;
export type MarUpdateRequest = z.infer<typeof marUpdateInput>;
export type ClinicalDischargeRequest = z.infer<typeof clinicalDischargeInput>;
export type IpdBillRequest = z.infer<typeof ipdBillInput>;
export type BedCleanRequest = z.infer<typeof bedCleanInput>;

const IST_OFFSET_MS = 19_800_000;
const DAY_MS = 86_400_000;

export function bedStayTaxRuleCode(
  wardType: string,
  dailyTariffPaise: number,
): 'IPD_ROOM_ICU' | 'IPD_ROOM_NON_ICU_5' | 'IPD_ROOM_NON_ICU_EXEMPT' {
  if (!Number.isInteger(dailyTariffPaise) || dailyTariffPaise < 0) {
    throw new Error('Daily tariff must be a non-negative integer in paise');
  }
  if (wardType === 'ICU' || wardType === 'CCU' || wardType === 'NICU') {
    return 'IPD_ROOM_ICU';
  }
  return dailyTariffPaise > 500_000 ? 'IPD_ROOM_NON_ICU_5' : 'IPD_ROOM_NON_ICU_EXEMPT';
}

export function calculateBillableDays(startedAtIso: string, endedAtIso: string): number {
  const startedMs = Date.parse(startedAtIso);
  const endedMs = Date.parse(endedAtIso);
  if (!Number.isFinite(startedMs) || !Number.isFinite(endedMs) || endedMs < startedMs) {
    throw new Error('Invalid bed stay timestamps');
  }
  const startIstDay = Math.floor((startedMs + IST_OFFSET_MS) / DAY_MS);
  const endIstDay = Math.floor((endedMs + IST_OFFSET_MS) / DAY_MS);
  return Math.max(1, endIstDay - startIstDay);
}

/**
 * Consolidates overlapping IST calendar days across mid-stay bed transfers so
 * each calendar day is billed at most once under the highest-tariff stay segment.
 */
export function calculateConsolidatedStayDays(
  stays: { id: string; daily_tariff_paise: number; started_at: string; ended_at: string }[],
): Map<string, number> {
  const result = new Map<string, number>();
  const dayWinners = new Map<number, { id: string; tariff: number; startedMs: number }>();

  for (const stay of stays) {
    if (!Number.isInteger(stay.daily_tariff_paise) || stay.daily_tariff_paise < 0) {
      throw new Error('Daily tariff must be a non-negative integer in paise');
    }
    const startedMs = Date.parse(stay.started_at);
    const endedMs = Date.parse(stay.ended_at);
    if (!Number.isFinite(startedMs) || !Number.isFinite(endedMs) || endedMs < startedMs) {
      throw new Error('Invalid bed stay timestamps');
    }
    result.set(stay.id, 0);
    const startIstDay = Math.floor((startedMs + IST_OFFSET_MS) / DAY_MS);
    const days = calculateBillableDays(stay.started_at, stay.ended_at);
    for (let offset = 0; offset < days; offset += 1) {
      const day = startIstDay + offset;
      const current = dayWinners.get(day);
      if (
        !current
        || stay.daily_tariff_paise > current.tariff
        || (stay.daily_tariff_paise === current.tariff && startedMs >= current.startedMs)
      ) {
        dayWinners.set(day, { id: stay.id, tariff: stay.daily_tariff_paise, startedMs });
      }
    }
  }

  for (const winner of dayWinners.values()) {
    result.set(winner.id, (result.get(winner.id) ?? 0) + 1);
  }
  return result;
}
