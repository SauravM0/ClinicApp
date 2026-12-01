import { ENV_CONFIG } from "./config";
import type {
  ApiErrorPayload,
  Appointment,
  AuditEventRecord,
  BedRecord,
  BillingServiceItem,
  ConsultationContent,
  DoctorOption,
  HealthResponse,
  InvoiceRecord,
  IpdAdmission,
  LabCatalogItem,
  LabCriticalAlert,
  LabOrderRecord,
  MarEntry,
  PatientRecord,
  PharmacyBatch,
  PharmacyItem,
  PharmacyReturnRecord,
  ScheduleH1Entry,
  StaffContextResponse,
  StaffLoginResponse,
  StreamTicketResponse,
  TpaClaimRecord,
  VisitDetail,
  VisitSummary,
  WardRecord,
} from "./types";

export class ApiClientError extends Error {
  readonly status: number;
  readonly requestId?: string;

  constructor(status: number, message: string, requestId?: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.requestId = requestId;
  }

  get code(): string {
    return `HTTP_${this.status}`;
  }

  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }

  get isFeatureDisabled(): boolean {
    return (
      this.status === 404 &&
      this.message.toUpperCase().includes("FEATURE_DISABLED")
    );
  }

  get isVersionConflict(): boolean {
    return this.status === 409;
  }
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const data = new TextEncoder().encode(text);
    const hashBuf = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  throw new Error("WebCrypto SHA-256 unavailable");
}

interface AuthHooks {
  getStaffToken: () => string | null;
  onUnauthorized: () => void;
}

let authHooks: AuthHooks = {
  getStaffToken: () => null,
  onUnauthorized: () => {},
};

export function registerAuthHooks(hooks: AuthHooks): void {
  authHooks = hooks;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT";
  body?: unknown;
  idempotencyKey?: string;
  bearerToken?: string | null;
  skipAuth?: boolean;
  rawText?: boolean;
  blob?: boolean;
}

async function rawRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = {};

  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (!opts.skipAuth) {
    const token =
      opts.bearerToken !== undefined ? opts.bearerToken : authHooks.getStaffToken();
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
  }

  if (method === "POST" || method === "PUT") {
    headers["Idempotency-Key"] = opts.idempotencyKey || newIdempotencyKey();
  }

  let res: Response;
  try {
    res = await fetch(`${ENV_CONFIG.apiBaseUrl}${path}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ApiClientError(
      0,
      `Network unreachable contacting ${ENV_CONFIG.apiBaseUrl}`
    );
  }

  if (res.status === 401 && !opts.skipAuth && opts.bearerToken === undefined) {
    authHooks.onUnauthorized();
  }

  if (!res.ok) {
    let payload: ApiErrorPayload | null = null;
    try {
      payload = (await res.json()) as ApiErrorPayload;
    } catch {
      payload = null;
    }
    throw new ApiClientError(
      res.status,
      payload?.message || `HTTP ${res.status} error`,
      payload?.requestId
    );
  }

  if (opts.blob) {
    return (await res.blob()) as T;
  }
  if (opts.rawText) {
    return (await res.text()) as T;
  }

  const text = await res.text();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

export const apiClient = {
  // Health & Auth & Context
  health: () => rawRequest<HealthResponse>("/health", { skipAuth: true }),
  login: (payload: { email: string; password: string; branchCode: string }) =>
    rawRequest<StaffLoginResponse>("/auth/login", {
      method: "POST",
      body: payload,
      skipAuth: true,
    }),
  logout: () => rawRequest<{ loggedOut: boolean }>("/auth/logout", { method: "POST" }),
  context: () => rawRequest<StaffContextResponse>("/context"),
  auditEvents: () => rawRequest<AuditEventRecord[]>("/audit"),

  // Patients, Doctors & Appointments
  searchPatients: (q?: string) =>
    rawRequest<PatientRecord[]>(
      `/patients${q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`
    ),
  registerPatient: (
    payload: {
      name: string;
      dob?: string;
      phone?: string;
      abha?: string;
      temporary?: boolean;
      gender?: string;
      dob_precision?: string;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<PatientRecord>("/patients", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  getPatient: (id: string) =>
    rawRequest<PatientRecord>(`/patients/${encodeURIComponent(id)}`),
  getPatientFhir: (id: string) =>
    rawRequest<Record<string, unknown>>(`/patients/${encodeURIComponent(id)}/fhir`),
  listDoctors: () => rawRequest<DoctorOption[]>("/doctors"),
  listAppointments: () => rawRequest<Appointment[]>("/appointments"),
  createAppointment: (
    payload: { patientId: string; doctorId: string; startsAt: string; endsAt: string },
    idempotencyKey?: string
  ) =>
    rawRequest<Appointment>("/appointments", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),

  // Visits, Queue & Stream Ticket
  listVisits: () => rawRequest<VisitSummary[]>("/visits"),
  getVisit: (id: string) =>
    rawRequest<VisitDetail>(`/visits/${encodeURIComponent(id)}`),
  checkInVisit: (
    payload: { patient_id: string; assigned_doctor_id?: string; appointment_id?: string },
    idempotencyKey?: string
  ) =>
    rawRequest<VisitSummary>("/visits/check-in", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  transitionVisit: (
    id: string,
    payload: {
      expected_version: number;
      target_state: "WAITING_DOCTOR" | "IN_CONSULT" | "COMPLETED" | "NO_SHOW";
    },
    idempotencyKey?: string
  ) =>
    rawRequest<VisitSummary>(`/visits/${encodeURIComponent(id)}/transitions`, {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  reassignVisit: (
    id: string,
    payload: { expected_version: number; doctor_id: string },
    idempotencyKey?: string
  ) =>
    rawRequest<VisitSummary>(`/visits/${encodeURIComponent(id)}/reassign`, {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  createQueueStreamTicket: () =>
    rawRequest<StreamTicketResponse>("/queue/stream-ticket", { method: "POST" }),

  // Clinical Draft, Sign, Addendum & PDF Download
  saveConsultationDraft: (
    visitId: string,
    payload: ConsultationContent & { expected_version: number },
    idempotencyKey?: string
  ) =>
    rawRequest<{ id: string; version: number; content_hash: string; created_at: string }>(
      `/visits/${encodeURIComponent(visitId)}/draft`,
      { method: "PUT", body: payload, idempotencyKey }
    ),
  signClinicalDocument: (
    documentId: string,
    payload: { expected_version: number; reviewed_content_hash: string },
    idempotencyKey?: string
  ) =>
    rawRequest<{ id: string; status: string; version: number; content_hash: string }>(
      `/clinical-documents/${encodeURIComponent(documentId)}/sign`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  addClinicalAddendum: (
    documentId: string,
    payload: { note: string; reason?: string },
    idempotencyKey?: string
  ) =>
    rawRequest<{ id: string; note: string; reason?: string; created_at: string }>(
      `/clinical-documents/${encodeURIComponent(documentId)}/addendum`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  downloadSignedPdf: (documentId: string, version: number) =>
    rawRequest<Blob>(
      `/clinical-documents/${encodeURIComponent(documentId)}/versions/${version}/download`,
      { blob: true }
    ),

  // Billing, Payments & Tally
  listBillingServices: () => rawRequest<BillingServiceItem[]>("/billing/services"),
  listInvoices: () => rawRequest<InvoiceRecord[]>("/invoices"),
  createInvoice: (
    payload: { visit_id: string; lines: Array<{ code: string; quantity: number }> },
    idempotencyKey?: string
  ) =>
    rawRequest<InvoiceRecord>("/invoices", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  finalizeInvoice: (
    id: string,
    payload: { expected_version: number },
    idempotencyKey?: string
  ) =>
    rawRequest<InvoiceRecord>(`/invoices/${encodeURIComponent(id)}/finalize`, {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  recordCashPayment: (
    payload: { invoice_id: string; amount_paise: number },
    idempotencyKey?: string
  ) =>
    rawRequest<Record<string, unknown>>("/payments/cash", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  createPaymentOrder: (payload: { invoice_id: string }, idempotencyKey?: string) =>
    rawRequest<{ id: string; provider_order_id: string; upi_uri: string; amount_paise: number; status: string }>(
      "/payments/orders",
      { method: "POST", body: payload, idempotencyKey }
    ),
  exportTallyXml: (dateIso: string) =>
    rawRequest<string>(`/exports/tally?date=${encodeURIComponent(dateIso)}`, {
      rawText: true,
    }),

  // Lab & Diagnostics
  listLabCatalog: () => rawRequest<LabCatalogItem[]>("/lab/catalog"),
  listLabOrders: (patientId?: string) =>
    rawRequest<LabOrderRecord[]>(
      `/lab/orders${patientId ? `?patient_id=${encodeURIComponent(patientId)}` : ""}`
    ),
  createLabOrder: (
    payload: { patient_id: string; visit_id: string; test_code: string },
    idempotencyKey?: string
  ) =>
    rawRequest<LabOrderRecord>("/lab/orders", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  collectLabSample: (
    orderId: string,
    payload: { sample_barcode: string },
    idempotencyKey?: string
  ) =>
    rawRequest<LabOrderRecord>(`/lab/orders/${encodeURIComponent(orderId)}/sample`, {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  processLabOrder: (orderId: string, idempotencyKey?: string) =>
    rawRequest<LabOrderRecord>(`/lab/orders/${encodeURIComponent(orderId)}/process`, {
      method: "POST",
      body: {},
      idempotencyKey,
    }),
  saveLabResultDraft: (
    orderId: string,
    payload: { result_value?: number; result_text?: string; unit: string },
    idempotencyKey?: string
  ) =>
    rawRequest<Record<string, unknown>>(
      `/lab/orders/${encodeURIComponent(orderId)}/result`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  verifyLabResult: (orderId: string, idempotencyKey?: string) =>
    rawRequest<Record<string, unknown>>(
      `/lab/orders/${encodeURIComponent(orderId)}/verify`,
      { method: "POST", body: {}, idempotencyKey }
    ),
  listLabCriticalAlerts: (patientId?: string) =>
    rawRequest<LabCriticalAlert[]>(
      `/lab/critical-alerts${patientId ? `?patient_id=${encodeURIComponent(patientId)}` : ""}`
    ),
  acknowledgeCriticalAlert: (alertId: string, idempotencyKey?: string) =>
    rawRequest<Record<string, unknown>>(
      `/lab/critical-alerts/${encodeURIComponent(alertId)}/ack`,
      { method: "POST", body: {}, idempotencyKey }
    ),

  // Pharmacy
  listPharmacyItems: () => rawRequest<PharmacyItem[]>("/pharmacy/items"),
  listPharmacyBatches: (sku?: string) =>
    rawRequest<PharmacyBatch[]>(
      `/pharmacy/batches${sku ? `?sku=${encodeURIComponent(sku)}` : ""}`
    ),
  dispensePharmacy: (
    payload: {
      patient_id: string;
      visit_id: string;
      patient_address: string;
      items: Array<{ sku: string; quantity: number }>;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<Record<string, unknown>>("/pharmacy/dispense", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  listPharmacyReturns: () => rawRequest<PharmacyReturnRecord[]>("/pharmacy/returns"),
  createPharmacyReturn: (
    payload: { patient_id: string; batch_id: string; quantity: number; reason: string },
    idempotencyKey?: string
  ) =>
    rawRequest<PharmacyReturnRecord>("/pharmacy/returns", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  inspectPharmacyReturn: (
    id: string,
    payload: { decision: "APPROVED" | "REJECTED" },
    idempotencyKey?: string
  ) =>
    rawRequest<Record<string, unknown>>(
      `/pharmacy/returns/${encodeURIComponent(id)}/inspect`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  listScheduleH1: () => rawRequest<ScheduleH1Entry[]>("/pharmacy/schedule-h1"),

  // IPD, MAR & TPA Claims
  listIpdWards: () => rawRequest<WardRecord[]>("/ipd/wards"),
  listIpdBeds: () => rawRequest<BedRecord[]>("/ipd/beds"),
  listIpdAdmissions: () => rawRequest<IpdAdmission[]>("/ipd/admissions"),
  admitIpdPatient: (
    payload: {
      patient_id: string;
      doctor_id: string;
      bed_id: string;
      visit_id?: string;
      admission_reason: string;
      is_mlc?: boolean;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<IpdAdmission>("/ipd/admissions", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  transferIpdBed: (
    admissionId: string,
    payload: {
      target_bed_id: string;
      expected_version: number;
      transferred_at?: string;
      reason?: string;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<IpdAdmission>(
      `/ipd/admissions/${encodeURIComponent(admissionId)}/transfer`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  listAdmissionMar: (admissionId: string) =>
    rawRequest<MarEntry[]>(`/ipd/admissions/${encodeURIComponent(admissionId)}/mar`),
  createAdmissionMar: (
    admissionId: string,
    payload: {
      medication_name: string;
      dose: string;
      route: string;
      scheduled_at: string;
      notes?: string;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<MarEntry>(`/ipd/admissions/${encodeURIComponent(admissionId)}/mar`, {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  administerMar: (
    marId: string,
    payload: { status: "GIVEN" | "HELD" | "REFUSED"; administered_at?: string; notes?: string },
    idempotencyKey?: string
  ) =>
    rawRequest<MarEntry>(`/ipd/mar/${encodeURIComponent(marId)}/administer`, {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  clinicalDischargeIpd: (
    admissionId: string,
    payload: {
      expected_version: number;
      discharge_summary: {
        final_diagnosis: string;
        hospital_course: string;
        discharge_advice: string;
        follow_up_date?: string;
      };
    },
    idempotencyKey?: string
  ) =>
    rawRequest<IpdAdmission>(
      `/ipd/admissions/${encodeURIComponent(admissionId)}/clinical-discharge`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  billIpdAdmission: (
    admissionId: string,
    payload: {
      mode?: "PROVISIONAL" | "FINAL";
      ended_at?: string;
      extra_lines?: Array<{ code: string; quantity: number }>;
      packages?: Array<{ code: string; quantity: number }>;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<InvoiceRecord>(
      `/ipd/admissions/${encodeURIComponent(admissionId)}/bill`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  recordIpdAdvance: (
    admissionId: string,
    payload: { amount_paise: number; method: "CASH" | "UPI" | "CARD" },
    idempotencyKey?: string
  ) =>
    rawRequest<Record<string, unknown>>(
      `/ipd/admissions/${encodeURIComponent(admissionId)}/advance`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  listAdmissionClaims: (admissionId: string) =>
    rawRequest<TpaClaimRecord[]>(
      `/ipd/admissions/${encodeURIComponent(admissionId)}/claims`
    ),
  createAdmissionClaim: (
    admissionId: string,
    payload: {
      insurer_name: string;
      policy_no: string;
      claim_use?: "preauthorization" | "claim";
      claimed_paise?: number;
      invoice_id?: string;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<TpaClaimRecord>(
      `/ipd/admissions/${encodeURIComponent(admissionId)}/claims`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  adjudicateIpdClaim: (
    claimId: string,
    payload: {
      decision: "PREAUTH_APPROVED" | "QUERY" | "APPROVED" | "PARTIAL" | "REJECTED";
      approved_paise?: number;
      copay_paise?: number;
      disallowed_paise?: number;
      disposition?: string;
      query_text?: string;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<TpaClaimRecord>(
      `/ipd/claims/${encodeURIComponent(claimId)}/adjudicate`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  settleIpdClaim: (
    claimId: string,
    payload: {
      utr_no: string;
      tds_194j_paise?: number;
      net_settled_paise: number;
      settled_at?: string;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<TpaClaimRecord>(
      `/ipd/claims/${encodeURIComponent(claimId)}/settle`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  createDoctorPayout: (
    payload: {
      admission_id?: string;
      invoice_id?: string;
      doctor_id: string;
      base_fee_paise: number;
      withholding_code?: string;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<Record<string, unknown>>("/ipd/doctor-payouts", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  completeIpdDischarge: (
    admissionId: string,
    payload: { expected_version: number; discharged_at?: string; notes?: string },
    idempotencyKey?: string
  ) =>
    rawRequest<IpdAdmission>(
      `/ipd/admissions/${encodeURIComponent(admissionId)}/complete-discharge`,
      { method: "POST", body: payload, idempotencyKey }
    ),
  cleanIpdBed: (
    bedId: string,
    payload: { target_status?: "AVAILABLE" | "MAINTENANCE"; expected_version?: number },
    idempotencyKey?: string
  ) =>
    rawRequest<BedRecord>(`/ipd/beds/${encodeURIComponent(bedId)}/clean`, {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),

  // Patient Portal (Separate Patient Bearer Context) & Consents / Outbox
  requestPatientOtp: (payload: { phone: string; uhid: string }, idempotencyKey?: string) =>
    rawRequest<{ id: string; expires_at: string; dev_otp?: string }>(
      "/patient/auth/otp/request",
      { method: "POST", body: payload, skipAuth: true, idempotencyKey }
    ),
  verifyPatientOtp: (
    payload: { challenge_id: string; otp: string },
    idempotencyKey?: string
  ) =>
    rawRequest<{ token: string; expires_in?: number; patient?: PatientRecord }>(
      "/patient/auth/otp/verify",
      { method: "POST", body: payload, skipAuth: true, idempotencyKey }
    ),
  logoutPatient: (patientToken: string) =>
    rawRequest<{ loggedOut: boolean }>("/patient/auth/logout", {
      method: "POST",
      bearerToken: patientToken,
    }),
  listPatientProfiles: (patientToken: string) =>
    rawRequest<PatientRecord[]>("/patient/profiles", { bearerToken: patientToken }),
  switchPatientContext: (patientToken: string, patient_id: string) =>
    rawRequest<Record<string, unknown>>("/patient/context", {
      method: "POST",
      body: { patient_id },
      bearerToken: patientToken,
    }),
  verifyPatientAbha: (patientToken: string, abha_number: string) =>
    rawRequest<Record<string, unknown>>("/patient/abha/verify", {
      method: "POST",
      body: { abha_number },
      bearerToken: patientToken,
    }),
  buildPatientAbdmBundle: (
    patientToken: string,
    payload: {
      visit_id: string;
      consent_artefact_id: string;
      requesterPublicKey?: string;
      requesterNonce?: string;
    }
  ) =>
    rawRequest<Record<string, unknown>>("/patient/abdm/bundles", {
      method: "POST",
      body: payload,
      bearerToken: patientToken,
    }),
  recordConsent: (
    payload: {
      patient_id: string;
      purpose: "ABDM_M2" | "RX_DELIVERY" | "APPOINTMENT_REMINDER";
      channel: "ABDM" | "WHATSAPP";
      language: "en" | "hi" | "mr";
      active: boolean;
      consent_artefact_id?: string;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<Record<string, unknown>>("/patient-consents", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  recordGuardianLink: (
    payload: {
      guardian_patient_id: string;
      dependent_patient_id: string;
      relation: string;
      vpc_verified: boolean;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<Record<string, unknown>>("/patient-guardian-links", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
  enqueueWhatsapp: (
    payload: {
      patient_id: string;
      purpose: "RX_DELIVERY" | "APPOINTMENT_REMINDER";
      template: "opd_rx" | "appointment_reminder";
      language: "en" | "hi" | "mr";
      payload: Record<string, unknown>;
    },
    idempotencyKey?: string
  ) =>
    rawRequest<Record<string, unknown>>("/outbox/whatsapp", {
      method: "POST",
      body: payload,
      idempotencyKey,
    }),
};
