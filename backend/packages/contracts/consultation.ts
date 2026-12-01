import { z } from 'zod';

const complaint = z.strictObject({
  text: z.string().trim().min(1).max(1000),
  duration_text: z.string().trim().max(100).optional(),
});
const observation = z.strictObject({
  code: z.string().trim().max(50).optional(),
  value: z.string().trim().min(1).max(200),
  unit: z.string().trim().max(50).optional(),
  observed_at: z.iso.datetime({ offset: true }).optional(),
});
const allergy = z.strictObject({
  substance: z.string().trim().min(1).max(200),
  reaction: z.string().trim().max(200).optional(),
  severity: z.string().trim().max(50).optional(),
});
const medication = z.strictObject({
  display_name: z.string().trim().min(1).max(200),
  dose: z.string().trim().min(1).max(100),
  route: z.string().trim().min(1).max(50),
  frequency: z.string().trim().min(1).max(100),
  duration: z.string().trim().min(1).max(100),
  instructions: z.string().trim().max(500).optional(),
});

const consultationFields = z.strictObject({
  complaints: z.array(complaint).max(50).default([]),
  observations: z.array(observation).max(100).default([]),
  allergy_status: z.enum(['UNKNOWN', 'NONE_REPORTED', 'KNOWN']).default('UNKNOWN'),
  allergies: z.array(allergy).max(50).default([]),
  assessment: z.string().trim().max(5000).optional(),
  medications: z.array(medication).max(50).default([]),
  follow_up: z.strictObject({
    date: z.iso.date().optional(),
    instructions: z.string().trim().max(1000).optional(),
  }).optional(),
  language: z.enum(['en', 'hi', 'mr']).default('en'),
});

const allergyRule = (v: { allergy_status: string; allergies: unknown[] }) =>
  v.allergy_status !== 'KNOWN' || v.allergies.length > 0;
const allergyIssue = { message: 'KNOWN allergy status requires at least one allergy', path: ['allergies'] };

export const consultationContent = consultationFields.refine(allergyRule, allergyIssue);
export const draftInput = consultationFields.extend({ expected_version: z.number().int().min(0) }).refine(allergyRule, allergyIssue);

export const checkInInput = z.strictObject({
  patient_id: z.uuid(),
  assigned_doctor_id: z.uuid().optional(),
  appointment_id: z.uuid().optional(),
  triage_priority: z.enum(['ROUTINE', 'STAT', 'EMERGENCY']).default('ROUTINE'),
  triage_reason: z.string().trim().min(1).max(500).optional(),
}).refine(input => input.triage_priority === 'ROUTINE' || Boolean(input.triage_reason), {
  message: 'STAT and emergency triage require a reason', path: ['triage_reason'],
});

export const transitionInput = z.strictObject({
  expected_version: z.number().int().min(1),
  target_state: z.enum(['WAITING_DOCTOR', 'IN_CONSULT', 'COMPLETED', 'NO_SHOW']),
});

export const reassignInput = z.strictObject({
  expected_version: z.number().int().min(1),
  doctor_id: z.uuid(),
});

export const signInput = z.strictObject({
  expected_version: z.number().int().min(1),
  reviewed_content_hash: z.string().regex(/^[a-f0-9]{64}$/, 'Expected a lowercase SHA-256 hex digest'),
});

export const addendumInput = z.strictObject({
  note: z.string().trim().min(1).max(5000),
  reason: z.string().trim().max(200).optional(),
});

export type ConsultationDraft = z.infer<typeof draftInput>;
