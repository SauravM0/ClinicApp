import { z } from 'zod';

const NRCES_PROFILE = 'https://nrces.in/ndhm/fhir/r4/StructureDefinition';
const IST_OFFSET_MS = 19_800_000;

export const PACKAGE_ITEM_TYPES = [
  'ROOM',
  'OT',
  'SURGEON',
  'LAB',
  'PHARMA_IPD',
  'RETAIL_CONSUMABLE',
] as const;

export type PackageItemType = (typeof PACKAGE_ITEM_TYPES)[number];

export const wardIndentInput = z.strictObject({
  item_id: z.uuid().optional(),
  sku: z.string().trim().min(1).max(60).optional(),
  quantity: z.number().int().min(1).max(9999),
}).refine(input => Boolean(input.item_id || input.sku), 'Either item_id or sku is required');

export const wardIndentReturnInput = z.strictObject({
  returned_qty: z.number().int().min(1).max(9999),
  reason: z.string().trim().min(1).max(240).optional(),
});

export const ipdAdvanceInput = z.strictObject({
  amount_paise: z.number().int().min(1).max(100_000_000),
  method: z.enum(['CASH', 'UPI', 'CARD']),
});

export const tpaSubmitInput = z.strictObject({
  insurer_name: z.string().trim().min(1).max(200),
  policy_no: z.string().trim().min(1).max(80),
  claim_use: z.enum(['preauthorization', 'claim']).default('preauthorization'),
  claimed_paise: z.number().int().min(1).max(100_000_000).optional(),
  invoice_id: z.uuid().optional(),
});

export const tpaAdjudicateInput = z.strictObject({
  decision: z.enum(['PREAUTH_APPROVED', 'QUERY', 'APPROVED', 'PARTIAL', 'REJECTED']),
  approved_paise: z.number().int().min(0).max(100_000_000).default(0),
  copay_paise: z.number().int().min(0).max(100_000_000).default(0),
  disallowed_paise: z.number().int().min(0).max(100_000_000).default(0),
  disposition: z.string().trim().min(1).max(500).optional(),
  query_text: z.string().trim().min(1).max(1000).optional(),
});

export const tpaSettleInput = z.strictObject({
  utr_no: z.string().trim().min(3).max(80),
  tds_194j_paise: z.number().int().min(0).max(100_000_000).default(0),
  net_settled_paise: z.number().int().min(0).max(100_000_000),
  settled_at: z.iso.datetime({ offset: true }).optional(),
});

export const doctorPayoutInput = z.strictObject({
  admission_id: z.uuid().optional(),
  invoice_id: z.uuid().optional(),
  doctor_id: z.uuid(),
  base_fee_paise: z.number().int().min(1).max(100_000_000),
  withholding_code: z.string().trim().min(1).max(40).default('TDS_194J_PRO'),
}).refine(input => Boolean(input.admission_id || input.invoice_id), 'Either admission_id or invoice_id is required');

export const dischargeCompleteInput = z.strictObject({
  expected_version: z.number().int().min(1),
  discharged_at: z.iso.datetime({ offset: true }).optional(),
  notes: z.string().trim().max(500).optional(),
});

export type WardIndentRequest = z.infer<typeof wardIndentInput>;
export type WardIndentReturnRequest = z.infer<typeof wardIndentReturnInput>;
export type IpdAdvanceRequest = z.infer<typeof ipdAdvanceInput>;
export type TpaSubmitRequest = z.infer<typeof tpaSubmitInput>;
export type TpaAdjudicateRequest = z.infer<typeof tpaAdjudicateInput>;
export type TpaSettleRequest = z.infer<typeof tpaSettleInput>;
export type DoctorPayoutRequest = z.infer<typeof doctorPayoutInput>;
export type DischargeCompleteRequest = z.infer<typeof dischargeCompleteInput>;

export interface PackageComponentAllocation {
  item_type: PackageItemType;
  description?: string;
  sac_hsn?: string;
  tax_rule_code?: string;
  allocated_amount_paise: number;
}

export function validatePackageAllocations(
  totalPaise: number,
  components: readonly PackageComponentAllocation[],
): { valid: true; totalPaise: number; allocatedPaise: number } {
  if (!Number.isInteger(totalPaise) || totalPaise < 0) {
    throw new Error('Package total must be a non-negative integer in paise');
  }
  if (components.length === 0) {
    throw new Error('Package must include at least one component allocation');
  }
  let allocatedPaise = 0;
  for (const component of components) {
    if (!Number.isInteger(component.allocated_amount_paise) || component.allocated_amount_paise < 0) {
      throw new Error('Package component allocation must be a non-negative integer in paise');
    }
    allocatedPaise += component.allocated_amount_paise;
  }
  if (allocatedPaise !== totalPaise) {
    throw new Error(`Package component allocations (${allocatedPaise}) must equal package total (${totalPaise})`);
  }
  return { valid: true, totalPaise, allocatedPaise };
}

export function calculateDoctorTds(baseFeePaise: number, tdsRateBps: number) {
  if (!Number.isInteger(baseFeePaise) || baseFeePaise <= 0) {
    throw new Error('Doctor base fee must be a positive integer in paise');
  }
  if (!Number.isInteger(tdsRateBps) || tdsRateBps < 0 || tdsRateBps > 10_000) {
    throw new Error('TDS rate in bps must be between 0 and 10000');
  }
  const tdsPaise = Math.round((baseFeePaise * tdsRateBps) / 10_000);
  return { baseFeePaise, tdsRateBps, tdsPaise, netPayablePaise: baseFeePaise - tdsPaise };
}

export function formatIstTimestamp(date: Date = new Date()): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return `${ist.toISOString().slice(0, 23)}+05:30`;
}

const inrMoney = (paise: number) => ({
  value: Number((paise / 100).toFixed(2)),
  currency: 'INR' as const,
});

const profiledEntry = (fullUrl: string, profile: string, resource: Record<string, unknown>) => ({
  fullUrl,
  resource: {
    meta: { profile: [`${NRCES_PROFILE}/${profile}`] },
    ...resource,
  },
});

function buildPatientEntry(
  fullUrl: string,
  input: {
    patientId: string;
    patientName: string;
    patientGender?: 'male' | 'female' | 'other' | 'unknown';
    patientDob?: string | null;
    abhaNumber?: string | null;
  },
) {
  return profiledEntry(fullUrl, 'Patient', {
    resourceType: 'Patient',
    identifier: [
      ...(input.abhaNumber ? [{ system: 'https://healthid.ndhm.gov.in', value: input.abhaNumber }] : []),
      { system: 'https://clinic.local/patient', value: input.patientId },
    ],
    name: [{ text: input.patientName }],
    gender: input.patientGender ?? 'unknown',
    ...(input.patientDob ? { birthDate: input.patientDob } : {}),
  });
}

function buildOrgEntry(fullUrl: string, name: string, system: string, value: string) {
  return profiledEntry(fullUrl, 'Organization', {
    resourceType: 'Organization',
    identifier: [{ system, value }],
    name,
  });
}

export interface CoverageEligibilityRequestInput {
  requestId: string;
  patientId: string;
  patientName: string;
  patientGender?: 'male' | 'female' | 'other' | 'unknown';
  patientDob?: string | null;
  abhaNumber?: string | null;
  insurerName: string;
  insurerId?: string;
  providerName: string;
  providerHfrId?: string;
  policyNo: string;
  purpose?: ('discovery' | 'validation' | 'benefits' | 'auth-requirements')[];
  createdAt?: string;
}

export function buildCoverageEligibilityRequestBundle(input: CoverageEligibilityRequestInput) {
  const created = input.createdAt ?? formatIstTimestamp();
  const reqRef = `urn:uuid:coverageeligibilityrequest-${input.requestId}`;
  const patientRef = `urn:uuid:patient-${input.patientId}`;
  const coverageRef = `urn:uuid:coverage-${input.requestId}`;
  const providerRef = `urn:uuid:provider-${input.requestId}`;
  const insurerRef = `urn:uuid:insurer-${input.requestId}`;

  return {
    resourceType: 'Bundle' as const,
    type: 'collection' as const,
    meta: { profile: [`${NRCES_PROFILE}/CoverageEligibilityRequestBundle`] },
    timestamp: created,
    entry: [
      profiledEntry(reqRef, 'CoverageEligibilityRequest', {
        resourceType: 'CoverageEligibilityRequest',
        identifier: [{ system: 'https://clinic.local/nhcx/eligibility', value: input.requestId }],
        status: 'active',
        purpose: input.purpose ?? ['benefits', 'validation'],
        patient: { reference: patientRef },
        created,
        provider: { reference: providerRef },
        insurer: { reference: insurerRef },
        insurance: [{ focal: true, coverage: { reference: coverageRef } }],
      }),
      buildPatientEntry(patientRef, input),
      profiledEntry(coverageRef, 'Coverage', {
        resourceType: 'Coverage',
        status: 'active',
        subscriberId: input.policyNo,
        beneficiary: { reference: patientRef },
        payor: [{ reference: insurerRef }],
      }),
      buildOrgEntry(providerRef, input.providerName, 'https://hfr.abdm.gov.in', input.providerHfrId ?? 'HFR-SYNTHETIC'),
      buildOrgEntry(insurerRef, input.insurerName, 'https://irdai.gov.in', input.insurerId ?? input.insurerName),
    ],
  };
}

export interface NhcxClaimItemInput {
  sequence: number;
  code: string;
  description: string;
  quantity: number;
  unitPricePaise: number;
  netPaise: number;
}

export interface NhcxClaimBundleInput {
  claimId: string;
  claimUse: 'preauthorization' | 'claim' | 'predetermination';
  patientId: string;
  patientName: string;
  patientGender?: 'male' | 'female' | 'other' | 'unknown';
  patientDob?: string | null;
  abhaNumber?: string | null;
  insurerName: string;
  insurerId?: string;
  providerName: string;
  providerHfrId?: string;
  practitionerId?: string;
  practitionerName?: string;
  practitionerHprId?: string;
  policyNo: string;
  admissionId: string;
  invoiceNo?: string | null;
  claimedPaise: number;
  items: NhcxClaimItemInput[];
  createdAt?: string;
}

export function buildNhcxClaimBundle(input: NhcxClaimBundleInput) {
  const created = input.createdAt ?? formatIstTimestamp();
  const claimRef = `urn:uuid:claim-${input.claimId}`;
  const patientRef = `urn:uuid:patient-${input.patientId}`;
  const coverageRef = `urn:uuid:coverage-${input.claimId}`;
  const providerRef = `urn:uuid:provider-${input.claimId}`;
  const insurerRef = `urn:uuid:insurer-${input.claimId}`;
  const practitionerRef = input.practitionerId ? `urn:uuid:practitioner-${input.practitionerId}` : undefined;

  const items = (input.items.length > 0 ? input.items : [{
    sequence: 1,
    code: 'IPD_PACKAGE',
    description: `IPD admission ${input.admissionId}`,
    quantity: 1,
    unitPricePaise: input.claimedPaise,
    netPaise: input.claimedPaise,
  }]).map(item => ({
    sequence: item.sequence,
    productOrService: {
      coding: [{ system: 'https://clinic.local/billing/service', code: item.code, display: item.description }],
    },
    quantity: { value: item.quantity },
    unitPrice: inrMoney(item.unitPricePaise),
    net: inrMoney(item.netPaise),
  }));

  return {
    resourceType: 'Bundle' as const,
    type: 'collection' as const,
    meta: { profile: [`${NRCES_PROFILE}/ClaimBundle`] },
    timestamp: created,
    entry: [
      profiledEntry(claimRef, 'Claim', {
        resourceType: 'Claim',
        identifier: [
          { system: 'https://clinic.local/nhcx/claim', value: input.claimId },
          ...(input.invoiceNo ? [{ system: 'https://clinic.local/invoice', value: input.invoiceNo }] : []),
        ],
        status: 'active',
        type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/claim-type', code: 'institutional' }] },
        use: input.claimUse,
        patient: { reference: patientRef },
        created,
        insurer: { reference: insurerRef },
        provider: { reference: providerRef },
        priority: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/processpriority', code: 'normal' }] },
        insurance: [{ sequence: 1, focal: true, coverage: { reference: coverageRef } }],
        ...(practitionerRef ? { careTeam: [{ sequence: 1, provider: { reference: practitionerRef } }] } : {}),
        item: items,
        total: inrMoney(input.claimedPaise),
      }),
      buildPatientEntry(patientRef, input),
      profiledEntry(coverageRef, 'Coverage', {
        resourceType: 'Coverage',
        status: 'active',
        subscriberId: input.policyNo,
        beneficiary: { reference: patientRef },
        payor: [{ reference: insurerRef }],
      }),
      buildOrgEntry(providerRef, input.providerName, 'https://hfr.abdm.gov.in', input.providerHfrId ?? 'HFR-SYNTHETIC'),
      buildOrgEntry(insurerRef, input.insurerName, 'https://irdai.gov.in', input.insurerId ?? input.insurerName),
      ...(practitionerRef ? [profiledEntry(practitionerRef, 'Practitioner', {
        resourceType: 'Practitioner',
        identifier: [{ system: 'https://hpr.abdm.gov.in', value: input.practitionerHprId ?? input.practitionerId }],
        name: [{ text: input.practitionerName ?? 'Treating doctor' }],
      })] : []),
    ],
  };
}

export interface NhcxClaimResponseInput {
  responseId: string;
  fhirClaimId: string;
  claimUse: 'preauthorization' | 'claim' | 'predetermination';
  patientId: string;
  patientName?: string;
  insurerName: string;
  insurerId?: string;
  outcome: 'queued' | 'complete' | 'error' | 'partial';
  statusDecision: 'PREAUTH_APPROVED' | 'QUERY' | 'APPROVED' | 'PARTIAL' | 'REJECTED';
  claimedPaise: number;
  approvedPaise: number;
  copayPaise?: number;
  disallowedPaise?: number;
  disposition?: string;
  queryText?: string;
  createdAt?: string;
}

export function buildNhcxClaimResponse(input: NhcxClaimResponseInput) {
  const created = input.createdAt ?? formatIstTimestamp();
  const responseRef = `urn:uuid:claimresponse-${input.responseId}`;
  const patientRef = `urn:uuid:patient-${input.patientId}`;
  const insurerRef = `urn:uuid:insurer-${input.responseId}`;
  const commReqRef = input.queryText ? `urn:uuid:communicationrequest-${input.responseId}` : undefined;
  const copayPaise = input.copayPaise ?? 0;
  const disallowedPaise = input.disallowedPaise ?? 0;

  return {
    resourceType: 'Bundle' as const,
    type: 'collection' as const,
    meta: { profile: [`${NRCES_PROFILE}/ClaimResponseBundle`] },
    timestamp: created,
    entry: [
      profiledEntry(responseRef, 'ClaimResponse', {
        resourceType: 'ClaimResponse',
        identifier: [{ system: 'https://clinic.local/nhcx/claim-response', value: input.responseId }],
        status: 'active',
        type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/claim-type', code: 'institutional' }] },
        use: input.claimUse,
        patient: { reference: patientRef },
        created,
        insurer: { reference: insurerRef },
        request: { identifier: { system: 'https://clinic.local/nhcx/claim', value: input.fhirClaimId } },
        outcome: input.outcome,
        disposition: input.disposition ?? input.statusDecision,
        adjudication: [
          { category: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/adjudication', code: 'submitted' }] }, amount: inrMoney(input.claimedPaise) },
          { category: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/adjudication', code: 'copay' }] }, amount: inrMoney(copayPaise) },
          { category: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/adjudication', code: 'deductible' }] }, amount: inrMoney(disallowedPaise) },
          { category: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/adjudication', code: 'benefit' }] }, amount: inrMoney(input.approvedPaise) },
        ],
        total: [
          { category: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/adjudication', code: 'submitted' }] }, amount: inrMoney(input.claimedPaise) },
          { category: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/adjudication', code: 'benefit' }] }, amount: inrMoney(input.approvedPaise) },
        ],
        ...(commReqRef ? { communicationRequest: [{ reference: commReqRef }] } : {}),
      }),
      buildPatientEntry(patientRef, { patientId: input.patientId, patientName: input.patientName ?? 'Synthetic patient' }),
      buildOrgEntry(insurerRef, input.insurerName, 'https://irdai.gov.in', input.insurerId ?? input.insurerName),
      ...(commReqRef ? [profiledEntry(commReqRef, 'CommunicationRequest', {
        resourceType: 'CommunicationRequest',
        status: 'active',
        subject: { reference: patientRef },
        payload: [{ contentString: input.queryText }],
      })] : []),
    ],
  };
}

export interface NhcxPaymentNoticeInput {
  noticeId: string;
  fhirClaimId: string;
  insurerName: string;
  insurerId?: string;
  providerName: string;
  providerHfrId?: string;
  utrNo: string;
  approvedPaise: number;
  tds194jPaise: number;
  netSettledPaise: number;
  paymentDate?: string;
  createdAt?: string;
}

export function buildNhcxPaymentNotice(input: NhcxPaymentNoticeInput) {
  const created = input.createdAt ?? formatIstTimestamp();
  const paymentDate = input.paymentDate ?? created.slice(0, 10);
  const noticeRef = `urn:uuid:paymentnotice-${input.noticeId}`;
  const reconciliationRef = `urn:uuid:paymentreconciliation-${input.noticeId}`;
  const insurerRef = `urn:uuid:insurer-${input.noticeId}`;
  const providerRef = `urn:uuid:provider-${input.noticeId}`;

  return {
    resourceType: 'Bundle' as const,
    type: 'collection' as const,
    meta: { profile: [`${NRCES_PROFILE}/PaymentNoticeBundle`] },
    timestamp: created,
    entry: [
      profiledEntry(noticeRef, 'PaymentNotice', {
        resourceType: 'PaymentNotice',
        identifier: [{ system: 'https://clinic.local/nhcx/payment-notice', value: input.noticeId }],
        status: 'active',
        request: { identifier: { system: 'https://clinic.local/nhcx/claim', value: input.fhirClaimId } },
        created,
        payment: { reference: reconciliationRef },
        recipient: { reference: providerRef },
        amount: inrMoney(input.netSettledPaise),
        paymentStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/paymentstatus', code: 'paid' }] },
      }),
      profiledEntry(reconciliationRef, 'PaymentReconciliation', {
        resourceType: 'PaymentReconciliation',
        identifier: [{ system: 'https://npci.org.in/utr', value: input.utrNo }],
        status: 'active',
        created,
        paymentDate,
        paymentIssuer: { reference: insurerRef },
        paymentAmount: inrMoney(input.netSettledPaise),
        paymentIdentifier: { system: 'https://npci.org.in/utr', value: input.utrNo },
        detail: [
          {
            type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/payment-type', code: 'payment' }] },
            request: { identifier: { system: 'https://clinic.local/nhcx/claim', value: input.fhirClaimId } },
            amount: inrMoney(input.netSettledPaise),
          },
          ...(input.tds194jPaise > 0 ? [{
            type: { coding: [{ system: 'https://clinic.local/nhcx/deduction', code: 'TDS_194J', display: `Approved ${input.approvedPaise} paise, TDS 194J` }] },
            request: { identifier: { system: 'https://clinic.local/nhcx/claim', value: input.fhirClaimId } },
            amount: inrMoney(input.tds194jPaise),
          }] : []),
        ],
      }),
      buildOrgEntry(insurerRef, input.insurerName, 'https://irdai.gov.in', input.insurerId ?? input.insurerName),
      buildOrgEntry(providerRef, input.providerName, 'https://hfr.abdm.gov.in', input.providerHfrId ?? 'HFR-SYNTHETIC'),
    ],
  };
}
