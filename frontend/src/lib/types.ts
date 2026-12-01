export type StaffRole =
  | "admin"
  | "reception"
  | "doctor"
  | "billing"
  | "nurse"
  | "lab_tech"
  | "pharmacist";

export interface ApiErrorPayload {
  statusCode?: number;
  message: string;
  requestId?: string;
}

export interface HealthResponse {
  status: string;
  mode: string;
}

export interface StaffLoginResponse {
  token: string;
  expiresIn: number;
}

export interface StaffContextResponse {
  clinic: string;
  branch: string;
  branch_code: string;
  role: StaffRole;
  user_id: string;
}

export type Gender = "male" | "female" | "other" | "unknown";
export type DobPrecision = "EXACT" | "MONTH_YEAR" | "ESTIMATED_YEAR";

export interface PatientRecord {
  id: string;
  uhid: string;
  name: string;
  dob: string | null;
  dob_precision?: DobPrecision | null;
  gender: Gender;
  phone?: string | null;
  abha?: string | null;
  abha_verified?: boolean;
  temporary?: boolean;
  possible_duplicates?: PatientRecord[];
  created_at?: string;
}

export interface DoctorOption {
  id: string;
  display_name: string;
  email?: string;
  reg_no?: string | null;
}

export interface Appointment {
  id: string;
  patient_id: string;
  doctor_id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  patient_name?: string;
  uhid?: string;
  doctor_name?: string;
}

export type VisitState =
  | "BOOKED"
  | "CHECKED_IN"
  | "WAITING_DOCTOR"
  | "IN_CONSULT"
  | "COMPLETED"
  | "NO_SHOW";

export interface VisitSummary {
  id: string;
  patient_id: string;
  token_no: number;
  state: VisitState;
  version: number;
  service_date: string;
  doctor_id?: string | null;
  patient_name?: string;
  uhid?: string;
  doctor_name?: string | null;
}

export interface ConsultationComplaint {
  text: string;
  duration_text?: string;
}

export interface ConsultationObservation {
  code?: string;
  value: string;
  unit?: string;
  observed_at?: string;
}

export interface ConsultationAllergy {
  substance: string;
  reaction?: string;
  severity?: string;
}

export interface ConsultationMedication {
  display_name: string;
  dose: string;
  route: string;
  frequency: string;
  duration: string;
  instructions?: string;
}

export type AllergyStatus = "UNKNOWN" | "NONE_REPORTED" | "KNOWN";

export interface ConsultationContent {
  complaints: ConsultationComplaint[];
  observations: ConsultationObservation[];
  allergy_status: AllergyStatus;
  allergies: ConsultationAllergy[];
  assessment?: string;
  medications: ConsultationMedication[];
  follow_up?: { date?: string; instructions?: string };
  language: "en" | "hi" | "mr";
}

export interface VisitDetail extends VisitSummary {
  document: {
    id: string;
    status: "DRAFT" | "SIGNED";
    current_version: number;
    signed_version_id?: string | null;
  } | null;
  draft: {
    content: ConsultationContent;
    content_hash: string;
    version: number;
    signed: boolean;
  } | null;
}

export interface BillingServiceItem {
  id: string;
  code: string;
  description: string;
  tax_rule_code: string;
  default_price_paise: number;
  sac_hsn?: string;
  rate_bps?: number;
}

export interface InvoiceRecord {
  id: string;
  visit_id?: string | null;
  admission_id?: string | null;
  invoice_type: string;
  status: "DRAFT" | "FINALIZED" | "PARTIALLY_PAID" | "PAID" | "VOIDED";
  invoice_no: string | null;
  subtotal_paise: number;
  tax_paise: number;
  total_paise: number;
  paid_paise: number;
  version: number;
  created_at: string;
  finalized_at?: string | null;
  patient_name?: string;
  uhid?: string;
  token_no?: number | null;
  lines?: Array<{
    id: string;
    service_code: string;
    description: string;
    sac_hsn: string;
    quantity: number;
    unit_price_paise: number;
    tax_rate_bps: number;
    subtotal_paise: number;
    tax_paise: number;
    total_paise: number;
  }>;
}

export interface LabCatalogItem {
  id: string;
  code: string;
  loinc_code: string;
  name: string;
  sample_type: string;
  tat_target_minutes: number;
  critical_low?: number | null;
  critical_high?: number | null;
  unit: string;
  ref_range_text: string;
}

export interface LabOrderRecord {
  id: string;
  patient_id: string;
  visit_id: string;
  test_code: string;
  test_name?: string;
  status: "ORDERED" | "SAMPLE_COLLECTED" | "IN_PROCESS" | "RESULT_DRAFT" | "VERIFIED";
  sample_barcode?: string | null;
  collected_at?: string | null;
  tat_target_minutes?: number;
  sla?: "ON_TRACK" | "WARNING" | "BREACHED" | null;
  patient_name?: string;
  unit?: string;
  result_id?: string | null;
  result_status?: string | null;
  result_value?: number | null;
  result_text?: string | null;
  is_critical?: boolean;
}

export interface LabCriticalAlert {
  id: string;
  lab_result_id: string;
  order_id: string;
  patient_id: string;
  test_code: string;
  result_value?: number | null;
  result_text?: string | null;
  unit?: string;
  acknowledged_at?: string | null;
  created_at: string;
}

export interface PharmacyItem {
  id: string;
  sku: string;
  generic_name: string;
  brand_name: string;
  hsn_code: string;
  tax_rule_code: string;
  schedule_class: "OTC" | "H" | "H1" | "X";
  reorder_level: number;
}

export interface PharmacyBatch {
  id: string;
  batch_no: string;
  expiry_date: string;
  mrp_paise: number;
  purchase_paise: number;
  qty_on_hand: number;
  quarantined: boolean;
  sku: string;
  brand_name: string;
}

export interface PharmacyReturnRecord {
  id: string;
  batch_id: string;
  quantity: number;
  patient_id: string;
  reason: string;
  status: "PENDING_INSPECTION" | "APPROVED" | "REJECTED";
  created_at: string;
}

export interface ScheduleH1Entry {
  id: string;
  dispense_id: string;
  sku: string;
  brand_name: string;
  batch_no: string;
  quantity: number;
  patient_name?: string;
  patient_address?: string;
  created_at: string;
}

export interface WardRecord {
  id: string;
  code: string;
  name: string;
  ward_type: string;
  daily_tariff_paise: number;
}

export interface BedRecord {
  id: string;
  ward_id: string;
  bed_code: string;
  status: "AVAILABLE" | "RESERVED" | "OCCUPIED" | "CLEANING" | "MAINTENANCE";
  ward_code?: string;
  ward_name?: string;
  ward_type?: string;
  daily_tariff_paise?: number;
}

export interface IpdAdmission {
  id: string;
  patient_id: string;
  doctor_id: string;
  current_bed_id: string;
  clinical_status: string;
  financial_status?: string;
  admission_reason: string;
  is_mlc: boolean;
  version: number;
  admitted_at: string;
  patient_name?: string;
  uhid?: string;
  doctor_name?: string;
  bed_code?: string;
  bed_status?: string;
  ward_code?: string;
  ward_name?: string;
  ward_type?: string;
  daily_tariff_paise?: number;
  discharge_summary?: Record<string, unknown> | null;
  bed_stays?: Array<{
    id: string;
    bed_code: string;
    ward_code: string;
    ward_name: string;
    started_at: string;
    ended_at?: string | null;
    daily_tariff_paise: number;
  }>;
}

export interface MarEntry {
  id: string;
  admission_id: string;
  medication_name: string;
  dose: string;
  route: string;
  scheduled_at: string;
  status: "SCHEDULED" | "GIVEN" | "HELD" | "REFUSED";
  administered_at?: string | null;
  notes?: string | null;
}

export interface TpaClaimRecord {
  id: string;
  admission_id: string;
  insurer_name: string;
  policy_no: string;
  claim_use: string;
  status: string;
  claimed_paise: number;
  approved_paise?: number | null;
  copay_paise?: number | null;
  disallowed_paise?: number | null;
  net_settled_paise?: number | null;
  utr_no?: string | null;
  tds_194j_paise?: number | null;
  created_at: string;
}

export interface AuditEventRecord {
  id: string;
  event_type: string;
  actor_id?: string | null;
  actor_role?: string | null;
  resource_type?: string | null;
  resource_id?: string | null;
  occurred_at: string;
  request_id?: string | null;
}

export interface BoardToken {
  token_number: string;
  station: string;
  coarse_state: string;
}

export interface StreamTicketResponse {
  ticket: string;
  expires_at: string;
}

export type CapabilityStatus =
  | "LOCAL_CAPTURE"
  | "SANDBOX_VALIDATED"
  | "PRODUCTION_CERTIFIED";

export interface IntegrationCapability {
  system: string;
  profile: string;
  status: CapabilityStatus;
  verified_at: string | null;
}
