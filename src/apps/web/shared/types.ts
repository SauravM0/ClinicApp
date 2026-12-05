import type { BranchModuleKey } from '../../../packages/contracts/enterprise-modules';

export interface Patient {
  id: string;
  uhid: string;
  name: string;
  dob: string | null;
  gender: string;
  dob_precision?: string | null;
  phone?: string | null;
  abha?: string | null;
  abha_verified?: boolean;
}

export interface Doctor {
  id: string;
  display_name: string;
  reg_no?: string | null;
}

export interface Appointment {
  id: string;
  patient_id?: string;
  doctor_id?: string;
  patient_name: string;
  patient_uhid?: string;
  doctor_name: string;
  starts_at: string;
  ends_at: string;
  status: string;
}

export interface Audit {
  id: string;
  action: string;
  entity_id: string;
  occurred_at: string;
}

export interface Visit {
  id: string;
  patient_id: string;
  appointment_id?: string | null;
  token_no: number;
  state: string;
  version: number;
  service_date: string;
  doctor_id: string | null;
  patient_name: string;
  uhid: string;
  doctor_name: string | null;
}

export type DraftContent = Record<string, unknown>;

export interface Draft {
  content: DraftContent;
  content_hash: string;
  version: number;
  signed: boolean;
}

export interface VisitDetail extends Visit {
  document: {
    id: string;
    status: string;
    current_version: number;
    signed_version_id: string | null;
  } | null;
  draft: Draft | null;
}

export interface Context {
  clinic: string;
  branch: string;
  branch_code: string;
  role: string;
  user_id: string;
}

export interface Service {
  code: string;
  description: string;
  tax_rule_code: string;
  default_price_paise: number;
}

export interface Invoice {
  id: string;
  visit_id: string | null;
  admission_id?: string | null;
  invoice_type?: string;
  status: string;
  invoice_no: string | null;
  subtotal_paise: number;
  tax_paise: number;
  total_paise: number;
  paid_paise: number;
  version: number;
  created_at: string;
  finalized_at: string | null;
  patient_name: string;
  uhid: string;
  token_no: number | null;
}

export interface PaymentOrder {
  id: string;
  invoice_id: string;
  status: string;
  amount_paise: number;
  upi_uri: string;
  provider_order_id: string;
}

export interface LabTest {
  id: string;
  code: string;
  name: string;
  tat_target_minutes: number;
  unit: string;
  ref_range_text?: string | null;
  critical_low?: number | null;
  critical_high?: number | null;
}

export interface LabOrder {
  id: string;
  patient_id: string;
  test_code: string;
  test_name: string;
  status: string;
  sla: string | null;
  result_value: number | null;
  result_text: string | null;
  unit?: string;
  ref_range_text?: string | null;
  range_flag?: string | null;
  sample_barcode?: string | null;
  is_critical: boolean;
  patient_name: string;
}

export interface CriticalAlert {
  id: string;
  order_id: string;
  test_name: string;
  created_at: string;
  closed_at: string | null;
  patient_name: string;
}

export interface PharmacyItem {
  id: string;
  sku: string;
  generic_name?: string;
  brand_name: string;
  hsn_code?: string;
  tax_rule_code?: string;
  schedule_class: string;
  reorder_level?: number;
}

export interface PharmacyBatch {
  id: string;
  sku: string;
  batch_no: string;
  expiry_date: string;
  mrp_paise?: number;
  purchase_paise?: number;
  qty_on_hand: number;
  quarantined: boolean;
}

export interface PharmacyReturn {
  id: string;
  patient_id: string;
  batch_id: string;
  quantity: number;
  reason: string;
  status: string;
  batch_no: string;
  sku: string;
  brand_name: string;
  patient_name: string;
  uhid: string;
  created_at: string;
  inspected_at: string | null;
}

export interface ScheduleH1Entry {
  id: string;
  drug_name: string;
  batch_no: string;
  patient_name: string;
  patient_address: string;
  doctor_reg_no: string;
  quantity: number;
  created_at: string;
}

export interface IpdWard {
  id: string;
  code: string;
  name: string;
  ward_type: string;
  daily_tariff_paise: number;
  total_beds: number;
  available_beds: number;
  occupied_beds: number;
  cleaning_beds: number;
}

export interface IpdBed {
  id: string;
  ward_id: string;
  bed_code: string;
  status: string;
  version: number;
  ward_code: string;
  ward_name: string;
  ward_type: string;
  daily_tariff_paise: number;
  admission_id: string | null;
  admission_status: string | null;
  patient_name: string | null;
  uhid: string | null;
}

export interface IpdBedStay {
  id: string;
  bed_id: string;
  ward_id: string;
  bed_code: string;
  ward_code: string;
  ward_name: string;
  ward_type: string;
  daily_tariff_paise: number;
  started_at: string;
  ended_at: string | null;
}

export interface IpdDischargeSummary {
  final_diagnosis?: string;
  hospital_course?: string;
  discharge_advice?: string;
  follow_up_date?: string;
}

export interface IpdAdmission {
  id: string;
  patient_id: string;
  doctor_id: string;
  visit_id: string | null;
  current_bed_id: string;
  status: string;
  admission_reason: string;
  is_mlc: boolean;
  admitted_at: string;
  clinically_discharged_at: string | null;
  discharged_at: string | null;
  discharge_summary: IpdDischargeSummary | null;
  version: number;
  patient_name: string;
  uhid: string;
  doctor_name: string;
  bed_code: string;
  bed_status: string;
  ward_code: string;
  ward_name: string;
  ward_type: string;
  daily_tariff_paise: number;
  bed_stays: IpdBedStay[];
}

export interface NursingMar {
  id: string;
  admission_id: string;
  medication_name: string;
  dose: string;
  route: string;
  scheduled_at: string;
  administered_at: string | null;
  status: string;
  notes: string | null;
  ordered_by_name?: string;
  nurse_name?: string | null;
}

export interface WardIndentLine {
  batch_id: string;
  quantity: number;
  returned_qty: number;
  unit_price_paise: number;
}

export interface WardIndent {
  id: string;
  sku: string;
  brand_name: string;
  quantity: number;
  returned_qty: number;
  status: string;
  lines: WardIndentLine[];
  created_at: string;
}

export interface TpaClaim {
  id: string;
  insurer_name: string;
  policy_no: string;
  claim_use: string;
  status: string;
  claimed_paise: number;
  approved_paise: number | null;
  copay_paise: number | null;
  disallowed_paise: number | null;
  net_settled_paise: number | null;
  tds_194j_paise: number | null;
  utr_no: string | null;
  created_at: string;
}

export interface BranchModule {
  module_key: BranchModuleKey;
  enabled: boolean;
  config_version: number;
  updated_at: string | null;
}

export interface AnalyticsOverview {
  patients: number;
  visits_today: number;
  appointments_today: number;
  lab_orders_today: number;
  invoices: number;
  billed_paise: number;
  collected_paise: number;
  outstanding_paise?: number;
  revenue_by_type?: { invoice_type: string; count: number; billed_paise: number; collected_paise: number }[];
  payments_by_method?: { method: string; total_paise: number }[];
  patients_waiting?: number;
  patients_in_consult?: number;
  active_admissions?: number;
  beds_available?: number;
  beds_unavailable?: number;
  overdue_lab_orders?: number;
  open_critical_lab_alerts?: number;
  active_staff?: number;
  inactive_staff?: number;
}
