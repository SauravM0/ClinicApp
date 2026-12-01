# 01 Product Research — End-to-End Indian Clinic & Hospital Management System

> **Scope:** Solo Clinic -> Polyclinic -> Multi-Branch Hospital (ABDM / FHIR R4 / NHCX / DPDP Act 2023 compliant).  
> **Standards:** All workflows specify IST (`Asia/Kolkata`) display with UTC storage, tenant/branch isolation (`tenant_id`, `branch_id`), idempotent mutations (`Idempotency-Key`), server-authoritative RBAC, and immutable audit logs.  
> **Tracker:** [`docs/00_SYNC_BOARD.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/00_SYNC_BOARD.md)

## Table of Contents

1. [Module 1: Reception, Front-Desk, Token Queue & Appointment Scheduling](#module-1-reception-front-desk-token-queue--appointment-scheduling)
2. [Module 2: Doctor OPD Console](#module-2-doctor-opd-console)
3. [Module 3: IPD, Bed/Ward Management, Nursing Charts & Discharge Summaries](#module-3-ipd-bedward-management-nursing-charts--discharge-summaries)
4. [Module 4: Pharmacy & Inventory Management](#module-4-pharmacy--inventory-management)
5. [Module 5: Lab & Diagnostics](#module-5-lab--diagnostics)
6. [Module 6: Billing, GST Compliance & TPA/Insurance Claims](#module-6-billing-gst-compliance--tpainsurance-claims)
7. [Module 7: Indian Healthcare Compliance & Security](#module-7-indian-healthcare-compliance--security)
8. [Module 8: Patient Portal & Mobile App](#module-8-patient-portal--mobile-app)
9. [Module 9: Multi-Branch Admin, Analytics & Competitor Gap Matrix](#module-9-multi-branch-admin-analytics--competitor-gap-matrix)
10. [Module 10: Advanced Roadmap](#module-10-advanced-roadmap)

---

## Module 1: Reception, Front-Desk, Token Queue & Appointment Scheduling

### 1.1 End-to-End Front-Desk & Multi-Station Flow

```mermaid
stateDiagram-v2
  [*] --> BOOKED: Online / WhatsApp / Phone Slot
  [*] --> CHECKED_IN: Walk-in / ABHA Scan & Share
  BOOKED --> CHECKED_IN: QR Self Check-in or Front Desk
  BOOKED --> RESCHEDULED: Patient / Doctor Leave Cascade
  BOOKED --> NO_SHOW: Grace Window Elapsed
  CHECKED_IN --> TRIAGE_PRIORITY: Red-Flag Screen Triggered
  TRIAGE_PRIORITY --> IN_CONSULT: STAT Override (Audit Logged)
  CHECKED_IN --> IN_TRIAGE_VITALS: Polyclinic Station Route
  CHECKED_IN --> WAITING_DOCTOR: Solo Clinic Direct Route
  IN_TRIAGE_VITALS --> IN_LAB_SAMPLE: Fasting / Pre-Consult Lab
  IN_TRIAGE_VITALS --> WAITING_DOCTOR: No Pre-Consult Lab
  IN_LAB_SAMPLE --> WAITING_DOCTOR: Sample Collected / TAT Running
  WAITING_DOCTOR --> IN_CONSULT: Doctor Calls Token
  WAITING_DOCTOR --> SKIPPED: Called Twice Without Response
  SKIPPED --> WAITING_DOCTOR: Reinstated by Reception
  SKIPPED --> NO_SHOW: Cutoff Reached
  IN_CONSULT --> AT_PHARMACY_EDUCATOR: e-Rx Signed
  AT_PHARMACY_EDUCATOR --> COMPLETED: Dispensed & Settled
  CHECKED_IN --> CANCELLED: Patient Left / Refunded
```

### 1.2 Registration, Identity & ABDM M1 Scan & Share

| Capability | Specification & Data Rules | Compliance / Guardrail |
|---|---|---|
| **UHID Generation** | Tenant-wide unique format `<TENANT_SHORT>-<YY>-<7-DIGIT-SEQ>` (e.g., `SPD-26-0001428`). Emergency/unidentified & offline-created patients receive temporary `TMP-<device-id>-<counter>` (or `TMP-<BRANCH>-<SEQ>`) | Offline creates commit `{device_id, lease_id, event_id, idempotency_key}` before server atomic allocation of canonical UHID & token; aliases retained in audit ledger |
| **Duplicate Prevention** | Fuzzy match on `phone_hmac` + `normalized_name` + `dob`/`gender` surfaces candidate profiles at registration | **Hard Rule:** Never auto-merge solely on shared family phone numbers; Reception/Admin triggers human-reviewed `merged_into_id` |
| **ABDM M1 Intake** | Reception displays clinic HFR Scan & Share QR; patient scans via ABHA app (PHR) -> JSON demographics + ABHA # + ABHA Address auto-populate intake queue | Tracks `LOCAL_CAPTURE` vs `ABDM_VERIFIED` (`abha_verified_at` + verification method); local capture never implies certification |
| **DOB & Minor Rules** | Supports `dob_precision` (`EXACT`, `MONTH_YEAR`, `ESTIMATED_YEAR`); `<18y` links `guardian_link` (`vpc_evidence_ref`, `valid_from/to`) | Triggers **DPDP Rule 10 Verifiable Parental Consent (VPC)** for portal/non-essential comms (Schedule IV exempts urgent care delivery) |
| **Zero-App Pre-Check-In** | Authenticated mobile web link sent via WhatsApp allows pre-visit demographics, prior Rx/lab upload, & DPDP multilingual notice (`en`/`hi`/`mr`) | Notice recorded as versioned `consent_event` (`purpose`, `notice_version`, `language`, `granted_at`, `channel`) |

### 1.3 Appointment Scheduling & Roster Engine

- **Slot Architecture:** Doctor schedules define `branch_id`, `room_id`, `session_window`, `slot_duration_min` (e.g., 10/15/20 min), `walk_in_buffer_pct` (e.g., 20–30% reserved capacity), and `visit_mode` (`IN_PERSON`, `TELECONSULT`, `FOLLOW_UP`).
- **Clinical & Priority Slot Blocks:** Configurable blocks prevent morning crowding — e.g., `07:30–10:30` prioritized for fasting blood draws, GDM/antenatal, pediatric, and outstation patients; afternoon/evening for routine follow-ups.
- **Follow-Up Window Rule:** Auto-detects prior `COMPLETED` consult within clinic-configured free/discounted follow-up window (e.g., `7 days`, same specialty/doctor) and tags `is_free_followup = true` on booking.
- **Concurrency & Double-Booking Lock:** Slot booking uses `Idempotency-Key` + transactional row lock (`(doctor_id, branch_id, slot_start_utc)` unique active constraint) preventing race-condition double bookings across web, WhatsApp, and reception.
- **Doctor Leave / Delay Cascade:** Marking a doctor delayed (`+30m`) or on emergency leave triggers batch rescheduling/reassignment UI and queues automated WhatsApp/SMS notifications to impacted `BOOKED` patients.

### 1.4 Token Queue, Triage & Lobby TV

| Feature | Operational Behavior | Privacy & SLA Rule |
|---|---|---|
| **Token Numbering & Offline Queue Lease** | Per-branch, per-session/day prefix (`D1-001` Doctor, `L-001` Lab, `P-001` STAT) assigned atomically at server check-in (`POST /queue/check-ins`) | Partitioned by `Asia/Kolkata` `service_date`; offline `8h` lease issues `TMP-<device-id>-<counter>` drafts only — server commits `event_id` + `idempotency_key` before canonical token allocation |
| **Emergency Triage (`STAT`)** | Red-flag screen (Chest pain, SpO2 `<92%`, BP `>=180/120`, Hypoglycemia `<70 mg/dL`, active bleed) | **Authorized `doctor` / `nurse` only** executes `is_stat = true` transition (reason + urgency + timestamp captured); ordinary sequence is preserved and waiting patients remain visible |
| **Multi-Station Routing** | Routing graph configurable per `TenantTier` and visit type (`OPD_NEW`, `OPD_LAB_FIRST`, `PHARMACY_ONLY`) | Real-time **Server-Sent Events (SSE)** updates every station board in `<2s` |
| **Missed-Token & Recall Policy** | 2 recalls spaced `3 min` apart -> moves to `SKIPPED`; reinstatable up to `2` times per session (`+2` slots behind active head); auto-closes to `NO_SHOW` at session cutoff (`+30 min` post-session) | Offline `TMP` check-ins synced after session cutoff route to `RESCHEDULE_NEEDED` or next open session (never silently lost); sync orders tokens by `occurred_at_device` + server sequence |
| **Lobby TV (`/display/queue`)** | Read-only SSE board authenticated via short-lived channel ticket `(tenant, branch, board, expiry)` with cursor/snapshot gap recovery | **Strict Allowlist:** `token_number`, `station`, `coarse_state` **only** — zero patient names, initials, phone, ABHA, or diagnosis |

### 1.5 WhatsApp Reminders & DLT SMS Fallback

- **Clinic-Owned WABA (Meta Cloud API):** Outbound messages dispatched via transactional outbox worker (`retries` with exponential backoff + DLQ).
- **Default Neutral Templates:** Appointment confirmation, `-24h` / `-2h` fasting prep reminder, and `"2 tokens ahead of you (~15 min)"` queue alert contain **zero diagnosis or sensitive specialty labels** unless patient has explicit WhatsApp clinical delivery consent.
- **DLT Compliance (India TRAI):** SMS fallback templates carry registered DLT `Template_ID` and `Entity_ID` for OTPs, slot confirmations, and critical lab/queue alerts when WhatsApp delivery fails or patient opts out.

### 1.6 Edge-Case Audit (Module 1)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **Shared Family Phone Number** | Overwriting spouse/child demographics or exposing private records | Phone is non-unique; lookup returns picker list (`Name + Age + Last Visit`); explicit confirmation required |
| **Internet Drop at Reception** | Clinic queue halts or collides during tier-2/3 broadband outage | Enrolled reception workstation (`8h` lease, Windows SQLite WAL bridge) issues `TMP-<device-id>-<counter>` draft & queues `{device_id, lease_id, event_id, idempotency_key}`; server validates lease & assigns canonical UHID/token atomically on sync |
| **Midnight / IST Shift Rollover** | Late evening OPD crossing 00:00 UTC (05:30 IST) resets queue mid-session | Token sequences partition by `clinic_local_date` (`Asia/Kolkata`) + `session_id`, never raw UTC date |
| **Patient Walks Out After Check-In** | Ghost tokens clog doctor queue & skew wait-time KPIs | Reception marks `CANCELLED` (or session cutoff moves `SKIPPED` -> `NO_SHOW`); triggers refund workflow if prepaid |
| **VIP / Clinical Priority Jump** | Undocumented queue manipulation causes patient complaints | `STAT` clinical jump restricted to `doctor`/`nurse` with mandatory reason; operational priority override requires `clinic_admin` role + audit entry without deleting ordinary sequence |

---

## Module 2: Doctor OPD Console

### 2.1 Single-Screen Consultation & Voice-to-Rx Workflow

```mermaid
flowchart LR
  V["Vitals & RMO Pre-Consult Draft"] --> C["Doctor Cockpit + Safety Banner"]
  ABDM["ABDM HIU External Records"] --> C
  AI["Voice-to-SOAP / Rx Draft en-hi-mr"] -->|"Human Review Gate"| C
  C --> DX["ICD-10 / SNOMED Diagnosis"]
  DX --> RX["e-Rx Builder + CDS Checks"]
  RX -->|"Allergy / eGFR / Pregnancy / Sched X"| GATE{"Safety & Reg Gate"}
  GATE -->|"Override w/ Reason or Fix"| SIGN["Doctor Digital Sign-Off"]
  SIGN --> LOCK[("Status: LOCKED + Addendum Only")]
  LOCK --> OUT1["Pharmacy Queue + Lab Orders"]
  LOCK --> OUT2["Devanagari PDF + WhatsApp / Portal / ABDM HIP"]
```

### 2.2 Vitals, Safety Banner & Pre-Consult Handoff

| Component | Fields & Automation | Clinical & Compliance Rules |
|---|---|---|
| **Vitals Pad** | Height (cm), Weight (kg), auto-BMI, BP (sitting/standing), SpO2 (%), Temp (°F/°C), Pulse, RR, Pain (0–10), RBS | Critical alerts on BP `>=180/120`, SpO2 `<92%`, Hypoglycemia `<70 mg/dL`; `<18y` prompts parents' heights with `UNAVAILABLE`/`DECLINED` codes (never blocks consult) |
| **Persistent Safety Banner** | Always-visible top bar: Drug Allergies, Pregnancy/Lactation/GDM status, Latest eGFR/CrCl, Anticoagulant/Implant flags | Pulled from verified patient master & latest lab results; unacknowledged severe allergy blocks e-Rx signing |
| **RMO / Nurse Pre-Assessment** | Chief complaints, HPI, past history, medication reconciliation, OCR-parsed prior labs/Rx | Saved strictly as `DRAFT` attributed to `nurse`/`rmo`; **never auto-signed** into Doctor's clinical record |
| **Longitudinal Snapshot** | Sparklines & tables for HbA1c, Fasting/PP Glucose, BP, Weight, Lipid panel, and 14-day CGM Time-in-Range | Zero-click visibility on consult load (`<1s` render) |

### 2.3 Clinical Templates, ICD-10 Coding & e-Prescription (`e-Rx`)

- **Specialty Templates:** Pre-built & customizable clinic templates (General OPD, Diabetes/Endocrinology, Cardiology, Pediatrics, OBG/Antenatal, Ortho, Derma) supporting keyboard macros (`/dm2`, `/htn`, `/uri`) and 1-tap **"Repeat Last Rx"** with selective toggle.
- **Dual-Coded Diagnosis:** Captures free-text clinical impression mapped in real time to **ICD-10** (billing/TPA/analytics) and **SNOMED-CT** (ABDM `OPConsultRecord`), storing `{code_system, code_value, display_text, certainty: PROVISIONAL | CONFIRMED}`.
- **e-Rx Formulation & Dosage Pictograms:**
  - Searches unified master (`Generic Name` + `Brand Name` + `Strength` + `Formulation`). Displays **Generic Name in CAPS / prominent print** alongside prescribed brand per NMC guidelines.
  - Auto-calculates total dispense quantity from `dose_units * frequency_pattern (1-0-1 / OD / BD / TDS / HS / SOS) * duration_days`.
  - Renders **multilingual patient-facing dosage pictograms** (Sun/Noon/Moon + Before/After Meal + Liquid ml/drops) in **English (`en`), Hindi (`hi`), Marathi (`mr`)** or configured regional script.
- **Clinical Decision Support (CDS) & Schedule Gates:**
  - **Tiered Alerts:** `HARD_BLOCK` / `REASON_REQUIRED` for severe drug-allergy cross-reactivity, contraindicated pregnancy Category X (e.g., isotretinoin, ACEi/ARB in pregnancy), and severe renal (`eGFR < 30`) contraindications; `SOFT_WARN` for moderate drug-drug interactions.
  - **Drugs & Cosmetics / Telemedicine Gate:** Flags **Schedule H1** and **Schedule X / NDPS** drugs. If encounter `visit_mode == TELECONSULT`, **hard-blocks Schedule X / Narcotic drugs and restricts List B/A rules per Telemedicine Practice Guidelines 2020**.

### 2.4 Voice-to-Rx & AI Clinical Assistant

- **Multilingual Dictation (`en` / `hi` / `mr` / Hinglish):** Ambient or push-to-talk audio streams to ASR + structured clinical extractor outputting `Chief Complaints`, `Observations`, `Provisional ICD-10`, `Draft Medications`, and `Lab Orders` into a highlighted **"AI Draft — Unverified"** staging pane.
- **Strict Human-in-the-Loop Rule:** AI-generated text/Rx is visually distinct, editable line-by-line, and **cannot** be persisted to the locked clinical record or transmitted to Pharmacy/Patient without explicit Doctor review and cryptographic sign-off. Audio recordings purge per clinic retention policy unless consented for QA.

### 2.5 Sign-Off, Immutability, Offline Draft Policy & PDF Generation

- **Mandatory Prescriber Credentials:** Server checks active `doctor` role, branch membership, and verified **NMC / State Medical Council Registration Number** (plus optional HPR ID) before `POST /encounters/{id}/sign`.
- **Immutable `clinical_document_version` & Addendums:** `encounter` tracks `base_version`, `signed_version`, `occurred_at`, `captured_at`, and `is_retrospective` with `If-Match` concurrency checks. Upon sign-off, an insert-only `clinical_document_version` stores encrypted canonical payload, SHA-256 hash, **signer & credential snapshot at sign-time**, `signature_time`, and `previous_version`. Post-sign corrections create a linked **Addendum** (`POST /encounters/{id}/addendums`) or replacement order event — original signed versions are never mutated.
- **Offline Draft & Signature Acceptance Policy:** Offline clinical notes remain `DRAFT` on enrolled devices (`8h` lease / `24h` ceiling); **offline final signatures are strictly prohibited**. Synced offline content enters `PENDING_SIGN_CONFIRMATION` — on reconnect, the server re-authorizes the signer, branch membership, and active `lease_id`, re-evaluates CDS against latest labs/allergies, and requires an explicit manual online Doctor sign click (if `base_version` diverges, `409 Conflict` retains both drafts for manual merge; never silent auto-sign or LWW).
- **Offline-Safe Devanagari PDF Engine:** Local network-off Chromium/Playwright worker bundled with **Noto Sans / Noto Sans Devanagari (OFL)** renders crisp A4/A5 Rx PDFs with clinic letterhead, QR verification link, dosage pictograms, and doctor signature block.

### 2.6 Edge-Case Audit (Module 2)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **Post-Sign Dosage Correction** | Overwriting signed PDF creates mismatch with already-dispensed pharmacy batch | Locked `clinical_document_version` is immutable; Doctor issues an **Addendum / new replacement Rx order** (`POST /encounters/{id}/addendums`) which alerts Pharmacy & Patient Portal |
| **Teleconsult Prescribing Schedule X** | Violation of Telemedicine Practice Guidelines 2020 | Server rejects `sign` containing `schedule = X` or `NDPS` when `encounter_type = TELECONSULT` |
| **Concurrent RMO/Offline Draft + Doctor Sign** | Doctor overwrites or misses late vital/offline edit | Optimistic concurrency (`If-Match` / `base_version`) returns `409 Conflict` and retains both drafts side-by-side for Doctor reconciliation |
| **Doctor Missing Verified NMC Reg No. or Expired Lease** | Legally invalid prescription or stale offline signer | `SIGN` endpoint hard-blocks (`403`/`422`) until verified `nmc_reg_no` & active `lease_id` pass server re-authorization |
| **Pediatric Weight-Based Overdose** | Wrong adult dose accidentally prescribed to 12 kg child | CDS validates mg/kg against latest recorded weight and warns when weight is >30 days stale for `<12y` patients |

---

## Module 3: IPD (In-Patient Department), Bed/Ward Management, Nursing Charts & Discharge Summaries

### 3.1 Bed Lifecycle & Admission-to-Discharge Flow

```mermaid
stateDiagram-v2
  [*] --> AVAILABLE
  AVAILABLE --> RESERVED: Pre-Admit / TPA Approved
  RESERVED --> OCCUPIED: Patient Admitted (IPD # + Active bed_stay)
  AVAILABLE --> OCCUPIED: Emergency / Direct Admit
  OCCUPIED --> TRANSFER_PENDING: Ward / ICU Transfer Ordered
  TRANSFER_PENDING --> OCCUPIED: Atomic Close/Open bed_stay
  OCCUPIED --> CLEANING: Clinical Discharge / Bed Vacated (Financial Independent)
  CLEANING --> AVAILABLE: Housekeeping Sign-off
  AVAILABLE --> MAINTENANCE: Engineering / Fumigation Block
  MAINTENANCE --> AVAILABLE: Cleared by Admin
```

### 3.2 Ward Hierarchy, Admission & Bed-Transfer Rules

| Domain | Specification & Structural Model | Regulatory & Concurrency Rules |
|---|---|---|
| **Ward & Bed Hierarchy** | `Branch -> Floor/Wing -> Ward/Unit (General, Twin, Single Deluxe, Suite, ICU, NICU, HDU, Daycare) -> Bed` | Each bed holds `base_tariff_paise`, `is_icu_unit`, `nursing_charge_paise`, `oxygen_ready`, `ventilator_ready` |
| **Admission Creation** | Converts OPD encounter or creates Direct ER/Planned admission (`POST /admissions`); generates `<BRANCH>-IPD-<YY>-<SEQ>` | Separate `admission.clinical_status` and `admission.financial_status`; partial unique index on `bed_stay (bed_id) WHERE ended_at_utc IS NULL` enforces one active stay per bed |
| **MLC Flagging** | `is_mlc = true` captures Police Station, FIR/DD No., brought-by details, & injury/poisoning summary | Sets `min_retain_until = +10y` (or state manual / court disposal lock) and restricts record edits |
| **Bed Transfer Ledger** | Immutable `bed_stay` rows store `bed_id`, `started_at_utc`, `ended_at_utc`, `tariff_paise`, `nursing_charge_paise`, `is_icu`, and `tax_rule_version` / rate snapshot | `POST /admissions/{id}/transfers` closes prior `bed_stay` and opens next `bed_stay` **in one transaction at exact UTC instant**; deduplicates same-IST-day transfer boundaries |
| **GST Bed-Day Rule** | Non-ICU room rent `> ₹5,000/day` triggers **5% GST (no ITC)** on full room rent; ICU/CCU/NICU & `<= ₹5,000/day` = **0% Exempt** | Mid-stay transfers calculate GST per `bed_stay` segment snapshot and **never rewrite prior interim invoices** |

### 3.3 Nursing Charts, MAR & OT Workflows

- **Nursing Shift Workbench:**
  - **5-Rights Medication Administration Record (MAR):** Displays active Doctor IPD orders (`Scheduled`, `STAT`, `PRN`, `IV Infusions`); Nurse scans/confirms Patient Band + Drug + Dose + Route + Time -> records `GIVEN`, `HELD` (with clinical reason, e.g., BP low), or `REFUSED`.
  - **Vitals, I&O & Glycemic Charts:** Shift-wise TPR/BP/SpO2/GCS charting, Intake/Output fluid balance (`IV + Oral` vs `Urine + Drain + Emesis`), and Bedside Capillary Blood Glucose + Insulin sliding-scale log.
  - **Ward Pharmacy Indents & Returns:** Nurses raise ward indents linked to `ipd_admission_id`; unused sealed strips/vials must be returned via **Pharmacy Return Credit** before final billing clearance.
- **OT & Procedure Management:**
  - Theatre slot booking (`OT-1`, `OT-2`), **WHO Surgical Safety Checklist** (Sign-In, Time-Out, Sign-Out), Pre-Op Anaesthesia Fitness, Intra-Op Anaesthesia Chart, Operative Note, and Implant/Consumable barcode log (with batch/serial traceability).
- **Break-Glass Emergency Access:** Cross-unit `doctor` or `nurse` responding to a Code Blue can invoke `BREAK_GLASS` (mandatory reason -> 4h temporary read access -> instant alert to `clinic_admin` + immutable audit entry).

### 3.4 Structured Discharge Summary & Dual Clearance Gate

- **Decoupled Clinical vs. Financial Clearance:**
  1. **Clinical Sign-Off (`CLINICALLY_DISCHARGED`):** Treating Consultant finalizes **Discharge Summary** (`DischargeSummaryRecord` NRCeS FHIR R4 profile): Admission/Discharge timestamps, Final ICD-10 Diagnoses, Chief Complaints & Course in Hospital, Procedures Performed, Key Investigation Results, Discharge Medications (`e-Rx`), Diet/Activity Advice, Red-Flag Warning Signs, and Follow-up Date. Clinical handover is **never delayed** by TPA settlement lag.
  2. **Departmental Clearance (`Gate Pass`):** Automated checklist tracks `Nursing Handover` + `Pharmacy Unused Return` + `Billing Settlement / TPA Approval`. Gate-pass release transitions bed to `CLEANING`.
- **Special Exit Modes:** Explicit structured templates for **LAMA / DAMA** (Left/Discharged Against Medical Advice with witnessed consent signature), **Transfer to Higher Center** (referral summary + ambulance vitals), and **Mortality / Death Summary** (cause-of-death ICD-10 + Form 4/4A MCCD workflow metadata).

### 3.5 Edge-Case Audit (Module 3)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **Mid-Stay ICU <-> Deluxe Transfer** | Wrongly charging 5% GST on ICU days, double-counting same-IST-day boundary, or rewriting prior bills | Single-transaction `bed_stay` close/open at exact UTC instant snapshots `tariff_paise` + `tax_rule_version`, deduplicates same-IST-day boundaries, and preserves prior interim invoices |
| **Doctor Discharges Patient While TPA Final Pending** | Either patient is held illegally or bed stays stuck blocking admissions | `admission.clinical_status = CLINICALLY_DISCHARGED` is strictly decoupled from `admission.financial_status = TPA_PENDING \| PENDING_SETTLEMENT`; clinical discharge never releases financial balance |
| **Unreturned Ward Medicines at Discharge** | Overbilling patient & inventory mismatch | Departmental gate-pass blocks `FINALIZE_IPD_BILL` until open ward indents are either `ADMINISTERED` on `nursing_mar` or `RETURNED` to Pharmacy |
| **Two Admissions Trying to Claim Same Bed** | Physical bed collision | PostgreSQL partial unique index on `bed_stay (bed_id) WHERE ended_at_utc IS NULL` + transactional lock |
| **LAMA Without Witnessed Sign-Off** | High medicolegal exposure | `exit_type = LAMA` requires mandatory risk-explanation acknowledgment + witness name/relation + digital/uploaded signed declaration |

---

## Module 4: Pharmacy & Inventory Management

### 4.1 FEFO Dispensing, Substitution & Partial-Return Flow

```mermaid
flowchart TD
  ERX["Signed e-Rx / Walk-In / IPD Indent"] --> SCH{"Schedule H1/X Check"}
  SCH -->|"No Valid Rx for H/H1/X"| BLK1["Hard Block Dispense"]
  SCH -->|"Valid Rx / OTC"| CDS["Re-Run Allergy + DDI + Renal CDS"]
  CDS -->|"Severe Conflict"| HOLD["Hold & Escalate to Doctor"]
  CDS -->|"Clear"| FEFO["FEFO Batch Auto-Pick: Earliest Valid Expiry"]
  FEFO --> EXP{"Batch Expired?"}
  EXP -->|"Yes"| BLK2["Hard Block Expired Batch"]
  EXP -->|"No"| SUB{"Brand Out of Stock?"}
  SUB -->|"Substitute Generic/Brand"| CONS["Log Policy / Patient Consent"]
  SUB -->|"Exact Match"| DISP["Row-Lock Batch + Append stock_movement"]
  CONS --> DISP
  DISP --> TAX{"OPD Retail vs IPD Composite"}
  TAX -->|"OPD Retail"| GST1["HSN GST 0/5/12/18% Invoice"]
  TAX -->|"IPD Inpatient"| GST0["0% Composite Supply Ledger"]
  DISP -.->|"Unused / Rx Changed"| RET["return_inspection -> Credit Note + Batch Restock / Quarantine"]
```

### 4.2 Inventory Master, UOM Harmonization & Batch Ledger

| Entity / Rule | Specification | Integrity & Tax Guardrail |
|---|---|---|
| **SKU & UOM Model** | Inventory tracks `base_unit` (e.g., `Tablet`, `ml`, `Vial`) alongside `pack_unit` (`Strip of 10`, `Strip of 15`, `Box of 100`) with exact integer `pack_size` | Eliminates Strip-vs-Tablet Tally/stock drift; POS accepts both `2 Strips` and `5 Tabs` seamlessly |
| **Batch & Expiry Ledger** | Tracks `(branch_id, sku_id, batch_no, expiry_date, mrp_paise, ptr_paise, qty_on_hand_base)` | **90 / 60 / 30-day** near-expiry dashboard alerts; server **hard-blocks** any batch where `expiry_date < clinic_local_date` |
| **FEFO Auto-Allocation** | Orders active non-quarantined batches by `expiry_date ASC, grn_created_at ASC`; splits across 2+ batches automatically when top batch has partial stock | Prevents silent expiry losses; manual batch override allowed only with logged `override_reason` (e.g., patient wants full single strip) |
| **Atomic Concurrency & `stock_movement`** | Dispense (`POST /prescriptions/{id}/dispense`) acquires row-level `SELECT ... FOR UPDATE` on targeted `pharmacy_batch` rows in deterministic FEFO order (never locking unrelated lots/SKUs), verifies `qty_on_hand_base >= requested_qty`, and inserts append-only `stock_movement` rows (`batch_id`, `movement_type`, `qty_base`, `reference_type/id`, `actor_id`, `occurred_at_utc`, `idempotency_key`) in one transaction | Prevents negative stock, eliminates whole-SKU lock contention, and makes duplicate `Idempotency-Key` retries strict no-ops |
| **GST & HSN Matrix** | Effective-dated HSN tax rules (`effective_from`/`effective_to`): life-saving/exempt drugs `0%`, standard formulations/devices `5%`/`12%`/`18%` per Sep 2025+ GST notifications | OPD retail applies HSN GST on **MRP-inclusive or discounted taxable base**; IPD ward dispenses bill as **0% Composite Healthcare Supply** |

### 4.3 Drug Safety, Regulatory Registers & Returns

- **Pharmacist CDS Gate:** Displays patient Allergies, Pregnancy flag, and eGFR band (strictly minimum clinical scope — never full psychiatric/unrelated EMR). Flags severe **Drug-Drug Interactions** (e.g., Warfarin + NSAID, Sulfonylurea + Fluoroquinolone hypoglycemia risk) and **Look-Alike Sound-Alike (LASA)** warnings.
- **Schedule H1 / X / Narcotic Register:** Every Schedule H1 or X dispense writes an immutable compliance log (`date_ist`, `patient_name`, `patient_address`, `prescriber_name`, `nmc_reg_no`, `drug_name`, `batch_no`, `qty`, `pharmacist_id`) exportable for Drug Control inspections.
- **Partial & Loose Returns (`return_inspection` & `Credit Note`):**
  - Enforces remaining returnable quantity invariant (`sum(returned_qty) <= net_dispensed_qty`) against original `dispense_line` + `pharmacy_batch` (`POST /pharmacy/returns`, repeat `Idempotency-Key` is a strict no-op).
  - **Inspection, Restock vs. Quarantine Split:** Every return passes through `return_inspection`. Unopened sealed strips within valid expiry restore sellable stock **only to the original `batch_id`** via append-only `stock_movement`; opened/loose/cold-chain-compromised goods route to `quarantine` (never sellable FEFO shelf).
  - **Exact Line-Level Reversal:** Refund credits **exact original `dispense_line`/`invoice_line` net taxable and GST paise values** (never re-computed floating percentages) via sequential `CN/<BRANCH>/<FY>/<SEQ>`.
- **Procurement & Inter-Branch Transfers:** Purchase Orders -> GRN (captures supplier GSTIN, invoice #, free bonus qty, batch, expiry, HSN) -> Vendor Debit Notes for near-expiry returns; Tier 3 supports central warehouse indents & branch-to-branch stock transfer challans.

### 4.4 Edge-Case Audit (Module 4)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **Same SKU, Two Batches with Different MRPs** | Wrong customer pricing or GST calculation on split batch dispense | POS creates separate invoice sub-lines per `(batch_id, mrp_paise)` so customer sees exact batch MRP & expiry on receipt |
| **Cut-Strip Loose Tablet Return** | Contaminated or damaged loose tablets re-entering FEFO shelf | Policy flag `allow_loose_restock = false` by default; financial refund goes to `QUARANTINE` bucket for audit/write-off |
| **Walk-In Customer Demands Schedule H1 Antibiotic** | Illegal OTC sale under Drugs & Cosmetics Rules | System hard-blocks H1/X checkout unless valid internal `e-Rx` or scanned external Doctor Rx (with Reg No.) is attached |
| **Brand Substitution Without Consent** | Patient confusion or therapeutic mismatch (e.g., narrow-therapeutic-index drugs) | Narrow-therapeutic-index list (`Levothyroxine`, `Warfarin`, `Phenytoin`, `Tacrolimus`) blocks auto-substitution; standard generics require logged patient/doctor consent |
| **Partial Return on Discounted Split-Tender Bill** | Refund exceeds net amount paid | Refund cap computed against `net_paid_paise` (`MRP - proportional_discount`) and settles via original mode / store credit |

---

## Module 5: Lab & Diagnostics (LIS / RIS)

### 5.1 Closed-Loop Sample, LIS & Critical-Value Workflow

```mermaid
stateDiagram-v2
  [*] --> ORDERED: Doctor / Walk-in Requisition
  ORDERED --> SAMPLE_COLLECTED: Barcode Printed & Scanned (Starts TAT SLA)
  SAMPLE_COLLECTED --> REJECTED_RECOLLECT: Hemolyzed / QNS / Clotted (Zero Re-bill)
  REJECTED_RECOLLECT --> SAMPLE_COLLECTED: Fresh Sample Collected
  SAMPLE_COLLECTED --> ANALYZER_IN_PROGRESS: LIS Dedupe (msg_id + payload_hash)
  ANALYZER_IN_PROGRESS --> LIS_QUARANTINE: Unknown Barcode or Hash Mismatch
  ANALYZER_IN_PROGRESS --> DRAFT_READY: Values Mapped + Ref Range Flagged
  DRAFT_READY --> VERIFIED_LOCKED: Pathologist Verify (Normal Range)
  DRAFT_READY --> CRITICAL_ESCALATION: Panic Range Crossed
  CRITICAL_ESCALATION --> CRITICAL_ACKED: Read-Back Ack (value, time, recipient)
  CRITICAL_ACKED --> VERIFIED_LOCKED: Pathologist Verify (Portal Publish Allowed)
  VERIFIED_LOCKED --> AMENDED: Post-Sign Correction (Appends v2 + Watermark)
```

### 5.2 Sample Tracking, TAT SLA & Analyzer LIS Bridge

| Stage / Component | Specification | SLA & Operational Rule |
|---|---|---|
| **Order & Prep** | Links `LOINC` code, specimen tube (`EDTA`, `SST`, `Fluoride`, `Sterile`), fasting requirement, & `tat_target_minutes` | Default TAT: `30m` STAT, `90m` urgent OPD panels, `1440m` cultures; 0% GST clinical diagnostic exemption |
| **Barcode Chain of Custody** | Thermal barcode (`sample_id`, `uhid`, `tube_type`, `collected_at_utc`) | `SAMPLE_COLLECTED` starts live **TAT countdown**; Amber warning at **75%** (`~68m`), Red escalation at **90%** (`~81m`) |
| **Sample Rejection** | Structured codes (`HEMOLYZED`, `QNS`, `CLOTTED`, `WRONG_TUBE`, `LIPEMIC`) | Automatically opens zero-cost **Recollect Task** at Phlebotomy & notifies patient/ward without duplicate billing |
| **LIS Bridge & Dedupe** | Edge bridge speaks **ASTM E1381/E1394** & **HL7 v2.x** (`Sysmex`, `Mindray`, `Erba`); inbound payloads persist to `inbox_event` keyed by unique analyzer `message_id` + `payload_hash` | Exact replay (same key + hash) is a no-op; **same `message_id` with mismatched `payload_hash`** or unmatched barcode routes to `LIS_QUARANTINE` |
| **Outsourced / Referral Lab** | Tracks external partner dispatch manifest, courier timestamp, & uploaded PDF/structured result | Separates outsourced lab turnaround from in-house SLA board |

### 5.3 Automated Report Generation, Critical Alerts & RIS/PCPNDT

- **Dynamic Reference Ranges & Delta Checks:** Evaluates numeric results against `(test_id, gender, age_range_days, pregnancy_flag)` (e.g., strict GDM 75g OGTT cutoffs, pediatric TSH). Flags `LOW`, `HIGH`, `CRITICAL_LOW`, `CRITICAL_HIGH`, plus **Delta Check** alerts when values swing sharply vs patient's prior visit (catching sample mix-ups).
- **Decoupled Draft, Verification, Escalation & Read-Back Ack:** Crossing panic bounds (`K+ > 6.5 / < 2.5`, `Glucose < 45 / > 500`, `Platelets < 20,000`, `Troponin+`, `Hb < 6.0 g/dL`) keeps result in `DRAFT` and enforces separate states:
  1. **Configurable Escalation:** Immediate SSE + SMS/Push pages Ordering `doctor` (or IPD Ward `nurse`); if unacknowledged after configurable `escalation_timeout_minutes` (default `10m`), escalates to fallback HOD / Clinic Admin.
  2. **Read-Back Acknowledgment (`POST /lab/results/{id}/critical-ack`):** Inserts immutable `critical_ack` capturing **communicated `value`, `acknowledged_at_utc`, `recipient_id`, and `action_or_bypass_note`**.
  3. **Verification & Publish Gate (`POST /lab/results/{id}/verify`):** `lab_tech` drafts only; `doctor`/`lab_verifier` (verified NMC Reg No.) signs to lock (`VERIFIED_LOCKED`). **Portal/WhatsApp publish and `GET` final patient APIs are strictly blocked until BOTH verifier sign-off AND critical read-back ack/bypass exist.**
- **Automated PDF & RIS/PCPNDT Compliance:** Playwright worker generates NABL-formatted PDF -> pushes to Doctor Cockpit, Patient Portal, WhatsApp (per consent), and ABDM `DiagnosticReportRecord`. Radiology (RIS) adds modality worklists, PACS/DICOM viewer links, and mandatory **PCPNDT Form F** capture with **2-year / litigation hold lock**.

### 5.4 Edge-Case Audit (Module 5)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **Analyzer Retransmit vs. Mutated Payload** | Duplicate results or silent overwrite of prior measurement | `inbox_event` dedupes `(analyzer_id, message_id)`: identical `payload_hash` = no-op; different `payload_hash` or orphan barcode = `LIS_QUARANTINE` |
| **Critical Value Unacknowledged During OPD Rush** | Delayed intervention for life-threatening K+/glucose | Configurable escalation timer (`worker.ts`) pages fallback supervisor; Patient Portal/WhatsApp publish blocked until verifier + `critical_ack` |
| **Post-Sign Lab Typo Discovery** | Silent mutation destroys medicolegal traceability | Verified report is immutable; correction creates `v2` marked **`AMENDED REPORT`** highlighting `old_value -> new_value` + reason + Pathologist re-sign + re-notification |
| **Hemolyzed Sample Recollection** | Reception re-charges patient for repeat draw | `REJECTED_RECOLLECT` generates a linked repeat specimen barcode under original paid `lab_order_id` (`charge = ₹0`) |
| **Incomplete Panel (e.g., 4 of 5 Tests Ready)** | Patient waits unnecessarily or misses partial urgent finding | Supports **Partial / Interim Verified Release** (`PRELIMINARY`) while keeping pending sub-tests (e.g., Culture) in `IN_PROGRESS` |

---

## Module 6: Billing, GST Compliance & TPA/Insurance Claims

### 6.1 Split Cash + Insurance & NHCX Claims Architecture

```mermaid
sequenceDiagram
  participant Desk as Billing / TPA Desk
  participant Bill as Billing & GST Engine
  participant NHCX as ABDM NHCX / TPA Portal
  participant Pay as Razorpay / UPI / Cash
  Desk->>Bill: Create IPD Provisional / OPD Draft (Paise + Effective-Dated GST)
  Desk->>NHCX: Submit FHIR R4 Pre-Auth + Policy + Estimate
  NHCX-->>Desk: Query (Additional Notes / Lab Proof)
  Desk->>NHCX: Submit Query Reply / Mid-Stay Enhancement
  NHCX-->>Bill: Pre-Auth Approved (Cap + Co-Pay + Room Limit)
  Desk->>Bill: Finalize Invoice (INV/BRANCH/FY/SEQ)
  Bill->>Bill: Split Liability -> TPA Receivable vs Patient Non-Med/Co-Pay
  Pay-->>Bill: Settle Patient Share (Advance + UPI + Card + Cash)
  Desk->>NHCX: Final Claim + FHIR DischargeSummary + Itemized Bill
  NHCX-->>Bill: Remittance Advice (Approved - Disallowed - TDS 194J)
```

### 6.2 Invoice Lifecycle, Split Tenders & Indian GST Engine

- **Immutable Numbering & Arithmetic:** All money stored as integer **paise**; every invoice/payment/refund requires `Idempotency-Key`. Sequential per-branch FY series: `INV/<BRANCH>/<FY>/<6-DIGIT-SEQ>` and `CN/<BRANCH>/<FY>/<6-DIGIT-SEQ>` (Apr–Mar FY). Finalized `invoice` and `invoice_line` snapshots freeze `description`, `tax_basis`/`tax_rule_version`, `unit_rate_paise`, effective tax rate, and `payer_allocation`; post-finalization adjustments issue `credit_note` (`CN`) / `refund` rows only.
- **Independent Claim vs. Patient Balance & Split-Tender Ledger:** Invoice separates `patient_balance_paise` and `claim_balance_paise` (`tpa_claim`), enforcing `sum(payment_allocation) <= invoice_total_paise`. Single finalized bill settles across `TPA Receivable` + `Advance Deposit` + `Razorpay / PhonePe UPI QR` (verified via raw-body HMAC + timestamp + amount/ref check in `inbox_event`, mismatched events quarantined) + `Direct UPI UTR` (`PENDING_RECONCILIATION`) + `Card POS` + `Cash` (Income Tax **Sec 269ST** `>= ₹2,00,000` cash guard + mandatory PAN).
- **Effective-Dated Indian GST Matrix (`tax_rule`, Never Hardcoded):**

| Supply Category | SAC / HSN | GST Rate | ITC Eligible | Billing & Tax Rule |
|---|---|---|---|---|
| **OPD Consult & Clinical Care** | SAC 999311/999312 | **0% Exempt** | No | Healthcare services by clinical establishment / RMP |
| **Diagnostics (Lab / Radiology)** | SAC 999311/999312 | **0% Exempt** | No | Remains exempt even if patient occupies `>₹5,000` IPD room |
| **IPD ICU / CCU / NICU Room** | SAC 999311 | **0% Exempt** | No | Critical care units exempt regardless of daily room tariff |
| **IPD Non-ICU Room `<= ₹5,000/day`** | SAC 999311 | **0% Exempt** | No | Evaluated per bed-day segment from `bed_stay` |
| **IPD Non-ICU Room `> ₹5,000/day`** | SAC 999311 | **5% GST** | **No** | Applies to **100% of room rent** for those bed-days (not only excess over ₹5k) |
| **IPD Medicines & Consumables** | Composite | **0% Exempt** | No | Supplied as part of composite inpatient healthcare |
| **OPD / Retail Pharmacy** | HSN 3004 etc. | **0% / 5% / 12% / 18%** | Yes | Effective-dated HSN table (reflects Sep 2025 GST rate reforms) |
| **Cosmetic / Aesthetic Procedures** | SAC 9997 | **18% GST** | Yes | Non-therapeutic procedures (e.g., aesthetic hair/skin) |

- **Package Component Allocation & Discount Caps:** Surgical/maternity packages maintain `package_component_allocation` metadata (`item_type`, `allocated_paise`, `sac_hsn`, `tax_category`) expanded into immutable `invoice_line` snapshots at finalization so `>₹5k` non-ICU room components or retail kits split GST accurately. Discount overrides enforce RBAC caps (`reception`/`pharmacist <= 5%`, `billing <= 10%`, `> 10%` or any refund requires `clinic_admin` approval + 2FA/audit reason).

### 6.3 TPA, Claim Reversals & TallyPrime Outbox Integration

- **Pre-Auth, Short-Settlement & Claim Reversal Policy:** `tpa_claim` tracks Policy # (encrypted), Room Cap, Co-Pay %, Pre-Auth, Enhancements, Disallowed Deductions, and TDS (`Sec 194J`/`194C`). When TPA short-approves at discharge, unpaid delta moves to `patient_balance_paise`. **Post-Settlement Reversal / Clawback Rule:** A TPA clawback/denial after settlement appends a new `tpa_claim` adjudication event without mutating the finalized `invoice`; per audited hospital policy, the disallowed delta either restores `patient_balance_paise` (recoverable AR) or triggers an admin-approved `credit_note`/`refund` adjusting exact component GST/line caps and emitting a Sec 194J TDS reversal voucher.
- **NHCX + Legacy Dual Mode:** Emits NRCeS **NHCX FHIR R4** bundles (`Coverage`, `Claim`, `ClaimResponse`, `Communication`, `PaymentNotice`) alongside legacy PDF/Excel packs without representing legacy packs as NHCX.
- **Doctor Payouts & Idempotent TallyPrime Export:** Consultant revenue share computes **10% TDS (Sec 194J)** on base fee excluding separately shown GST. TallyPrime XML/JSON exports run asynchronously via `outbox_event` (`TALLY_EXPORT` queue) with idempotent batch keys: daily consolidated summary vouchers for OPD/Retail Pharmacy + granular bill-by-bill vouchers for IPD/TPA/Corporate `Sundry Debtors` + Credit Note deltas.

### 6.4 Edge-Case Audit (Module 6)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **TPA Room-Cap Proportionate Deduction** | Hospital assumes ₹5,000 room cap affects only room line; TPA deducts 37.5% across surgeon/OT fees | Pre-auth calculator warns billing desk upfront on room-eligibility mismatch (`Actual ₹8k vs Cap ₹5k`) and estimates `patient_balance_paise` |
| **Manual UTR + Webhook Replay / Mismatch** | Double credit or tampered amount from webhook | `inbox_event` enforces unique provider event key + raw-body HMAC + timestamp window + amount/currency/ref verification (mismatches quarantined; replays no-op) |
| **Mid-Stay GST Rate / Tariff Change** | Retroactively re-taxing already-elapsed bed-days | Each `bed_stay` and finalized `invoice_line` snapshots `tax_rule_version` & `unit_rate_paise` at the effective timestamp |
| **Post-Settlement Refund / Claim Clawback** | Deleting paid invoice breaks GST GSTR-1 sequence | Hard block on deleting `FINALIZED` bills; admin-approved `credit_note` (`CN/<BRANCH>/<FY>/<SEQ>`) + claim adjustment preserves independent claim vs patient ledgers |
| **Cashier Shift Handover Variance** | Unexplained cash drawer shortages | Mandatory audited Shift Close balances `payment` allocations (`Cash/Card/UPI/Refunds`) against physical cash count & POS settlement batch |

---

## Module 7: Indian Healthcare Compliance & Security

### 7.1 ABDM M1–M3, Fidelius & DPDP Consent Flow

```mermaid
sequenceDiagram
  participant Pat as Patient (ABHA / Portal)
  participant Clinic as Clinic HMS (Data Fiduciary)
  participant CM as ABDM Consent Manager
  participant Ext as External HIP / HIU
  Pat->>Clinic: M1 Scan & Share / OTP -> Verified ABHA + DPDP Consent
  Clinic->>CM: M2 Link Care Context (OPD / Lab / Discharge)
  Ext->>CM: Request Patient Records (Consent Artefact)
  CM-->>Clinic: Consent Grant Webhook
  Clinic->>Ext: Push Fidelius-Encrypted NRCeS FHIR R4 Bundle
  Note over Clinic,Ext: M3 HIU Flow: Doctor Requests External History
  Clinic->>CM: Initiate HIU Consent Request (Purpose + Date Window)
  Pat->>CM: Approves Consent on ABHA App
  Ext-->>Clinic: Push Encrypted FHIR Bundle -> Decrypt via Fidelius (Temp View)
```

### 7.2 ABDM Milestones, Adapter Capability Flags & NRCeS FHIR R4 Standards

- **Adapter Capability Registry (Release Gate):** Every facility/adapter/profile pair explicitly reports `LOCAL_CAPTURE`, `SANDBOX_VALIDATED`, or `PRODUCTION_CERTIFIED`. Feature flags block live traffic unless NHA onboarding, sandbox tests, endpoint/security checks, and profile validation evidence are recorded.

| Component | Technical & Regulatory Standard | Implementation & Certification Boundary |
|---|---|---|
| **HFR & HPR Verification** | NHA **HFR** per `branch_id` + **HPR** per `doctor` + NMC/State Medical Council Reg | Separately verified storing `source`, `retrieved_at`, and `status` (never inferred from free-text reg no.) |
| **M1 (ABHA & Scan & Share)** | 14-digit ABHA & ABHA Address creation/verification via Aadhaar/Mobile OTP + Scan & Share QR | Encrypted `abha_cipher` + `abha_hmac`; `abha_verified_at` & verification method stored separately — local capture never implies ABDM certification |
| **M2 (HIP + Fidelius)** | Care Context linking + NRCeS v6.5.0 FHIR R4 (`OPConsultRecord`, `PrescriptionRecord`, `DiagnosticReportRecord`, `DischargeSummaryRecord`, etc.) | **Fidelius** (short-Weierstrass Curve25519 + HKDF-SHA256 + AES-256-GCM, validated vs official vectors); invalid FHIR bundles are rejected/quarantined prior to outbound push; zero outbound plaintext PHI |
| **M3 (HIU)** | Request only named purpose, data categories, and date range; patient approves on ABHA app | Verifies **consent artefact signature, expiry, and permitted actors** before decrypt; renders external records with provenance (never silent merge into clinician chart) |
| **Standard Terminologies** | `SNOMED-CT`, `ICD-10`, `LOINC`, `NRCeS Drug/Route Codes` | Store `system`, `code`, `display`, `version`, and original text; validate cardinality/terminology against pinned NRCeS v6.5.0 package |

### 7.3 DPDP Act 2023 & DPDP Rules 2025 (G.S.R. 846(E)) Governance

- **Legal Accountability Split & Phasing:** **Clinic / Hospital = Data Fiduciary**; **Platform SaaS = Data Processor** under DPA + Rule 6 controls. Official Nov 2025 notification phases commencement: **Rules 1, 2, 17–21 at publication; Rule 4 at 1 year; Rules 3, 5–16, 22–23 at 18 months** — build configurable compliance controls and recheck official text/corrigenda before launch.

| DPDP Mandate | Legal Requirement | System Architecture & Control |
|---|---|---|
| **Notice & Granular Consent (Rule 3)** | Clear itemized notice in English / 8th-Schedule languages (`en`, `hi`, `mr`); simple withdrawal | Versioned `consent_event` ledger separated by purpose (`clinical_care`, `whatsapp_direct_pdf`, `abdm_sync`, `analytics`); withdrawal halts optional processing instantaneously |
| **Minors (`<18y`) — Rules 10–12 & Sch. IV** | **Verifiable Parental Consent (VPC)**; strict prohibition on behavioral tracking, profiling, or ads | `guardian_link` records `vpc_evidence_ref` + `valid_from/to` (age flag alone insufficient); **Schedule IV** enables essential clinical care & child safety without marketing/tracking |
| **Security Safeguards (Rule 6)** | Encryption, masking, RBAC, backups, & **>= 1 year** audit log retention | `TLS 1.2+` in transit; KMS/HSM KEK wraps per-tenant DEK (`AES-256-GCM` with AAD `(tenant_id, table, row_id, field, key_version)`), HMAC-SHA256 blind indexes, immutable WORM audit archive |
| **Breach Response (Rule 7)** | Patient notice without undue delay + initial & **72-hour detailed report to DPBI** (plus **CERT-In 6h** coordination) | Incident export tool dumps affected `tenant_id` / `consent_id` scope & triggers templated bilingual breach notices after legal review |
| **Erasure vs. Statutory Hold (Rule 8)** | Erase personal data after purpose ceases *unless* statutory retention applies (Sec 8(7)) | Purge workflow scrubs/pseudonymizes non-statutory metadata while `retention_policy` **Statutory Retention Lock** blocks premature clinical deletion |

- **Statutory Retention Lock Schedule:**
  - **OPD / IPD Clinical Case Sheets (NMC / CEA / NABH):** Minimum **3–5 years** (state-configurable `retention_policy`).
  - **PCPNDT Form F & Obstetric USG:** Minimum **2 years** or **until final disposal of legal proceedings** (`litigation_hold`).
  - **Medico-Legal Cases (MLC):** Minimum **10 years** (DGHS standard) or **until court disposal**.

### 7.4 RBAC, Encryption & Immutable Audit Logs

- **Authoritative Server RBAC:** Dual auth contexts (**Staff JWT + MFA for privileged roles** vs **Patient OTP/ABHA**). Tenant (`tenant_id`) and Branch (`branch_id`) enforced via PostgreSQL `FORCE ROW LEVEL SECURITY` (`app.tenant_id`, `app.branch_id`) and composite tenant FKs.
- **Sensitive Access & Break-Glass Auditing:** Reads on clinical notes by `clinic_admin`, psychiatric/HIV/MLC encounters, or cross-branch `BREAK_GLASS` (4h TTL + reason) write append-only hash-chained `audit_event` rows (DB app role cannot `UPDATE`/`DELETE`; periodic signed WORM export).

### 7.5 Edge-Case Audit (Module 7)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **Patient Requests Full DPDP Deletion on Active MLC Record** | Destroying statutory medicolegal evidence violates law | Retention engine denies clinical purge with exact statutory citation (`MLC 10y Hold`), while pseudonymizing/scrubbing non-statutory profile & marketing tokens |
| **Minor Patient Turns 18 Years Old** | Parent retains unauthorized access to adult clinical records | Birthday cron / read-time auth check flags `18th birthday transition`, revokes `guardian_link` access, and prompts patient for self-verification |
| **ABDM Consent Signature/Expiry Mismatch** | HIU fetches or displays external records without valid patient authority | HIU adapter validates consent artefact cryptographic signature, `expiry`, `permitted_actors`, and scope before Fidelius decrypt; expired artefacts purge cached external views |
| **Staff / Doctor Resigns or Is Terminated** | Old JWT accesses records, or deleting user breaks historical Rx PDFs | User status -> `REVOKED` immediately invalidates sessions while preserving immutable signer & NMC credential snapshot inside `clinical_document_version` |
| **KEK/DEK Key Rotation Without Downtime** | Decryption failure on older encrypted patient PII | Envelope encryption versions every ciphertext AAD with `key_version`; background dual-read/re-wrap job rotates KEK/DEKs zero-downtime |

---

## Module 8: Patient Portal & Mobile App

### 8.1 Zero-Install Mobile Web + Teleconsultation + Vault Architecture

```mermaid
flowchart LR
  WA["WhatsApp Deep Link / OTP"] --> PWA["Responsive Web Portal + Optional TWA App"]
  ABHA["ABHA Login / Scan"] --> PWA
  PWA --> FAM{"Family Profile Switcher"}
  FAM -->|"Adult Consent / Minor VPC"| HOME["Live Token Tracker + 7d Follow-Up"]
  FAM --> TELE["WebRTC Video Room + Audio Fallback"]
  FAM --> VAULT["Records Vault: e-Rx / Lab PDF / Invoices"]
  FAM --> REM["Multilingual Med Reminders + GDM/BP Home Logs"]
  REM -->|"Abnormal Glucose/BP"| TRIAGE["Clinic Educator / Doctor Triage Queue"]
```

### 8.2 Delivery Model, Auth & Family Switcher

| Layer | Design Choice | India Tier-2/3 & Compliance Rationale |
|---|---|---|
| **Client Channel** | **Mobile-First Responsive Web + PWA (`/patient/*`, API `/api/v1/patient/*`)** in `en` / `hi` / `mr`; optional Play Store TWA wrapper | Eliminates 100 MB native app drop-off on budget Android phones; works smoothly on `360px` screens & 3G/4G connections |
| **Auth, Rate Limits & `guardian_link`** | Rate-limited Mobile OTP (DLT SMS / WhatsApp) or ABHA login; `guardian_link` (`vpc_evidence_ref`, `valid_from/to`, `revoked_at`) governs dependent profiles | Re-resolves guardian authorization & `consent_event` **at every read time** (no implicit family access; age flag alone insufficient) |
| **Live Visit Companion** | Real-time token countdown (`"2 tokens ahead"`), QR self check-in, pre-visit PDF/image upload, 1-tap UPI payment | Client-side image compression target `< 1 MB` with **`10 MB` hard server upload cap** + magic-byte MIME validation (`PDF`/`JPEG`/`PNG`) |

### 8.3 Teleconsultation (Telemedicine Practice Guidelines 2020)

- **Browser WebRTC Engine:** Peer-to-peer WebRTC with **TURN/STUN relay fallback** for strict carrier NATs (Jio/Airtel CGNAT) and automatic **bandwidth-adaptive downgrade** (HD Video -> Low-res Video -> Audio-only -> PSTN callback link) when packet loss spikes.
- **Regulatory Guardrails:**
  - **Explicit Consent Banner:** Recorded prior to video join (`teleconsult_consent = true`, timestamp, actor).
  - **Doctor Credential Display:** Patient sees Doctor Name, Qualification, and NMC/State Medical Council Reg No. inside consultation UI.
  - **Prescribing Restrictions:** Encounter flagged `TELECONSULT` enforces List O/A/B safeguards and **hard-blocks Schedule X / NDPS drugs**; signed e-Rx PDF pushes immediately upon consultation completion.

### 8.4 Medical Records Vault & Medication Reminders

- **Medical Records Vault:** Chronological timeline partitioned by visit/family member containing **strictly signed/verified** artifacts: signed e-Rx PDFs (with regional dosage pictograms), verified Lab/Radiology reports, Diet/Educator plans, IPD Discharge Summaries, and GST Invoices. Draft/unverified reports are **never** exposed to the portal.
- **DPDP Self-Service Center:** Patients view active consents (`clinical_care`, `whatsapp_direct_pdf`, `abdm_share`), revoke optional consents in 1 tap, and submit DPDP data export or erasure requests (subject to statutory retention locks).
- **Medicine Reminders, Neutral Links & Chronic Home Logs:**
  - Parses structured e-Rx frequency (`1-0-1`, `OD`, `HS`, `Before/After Meal`) into IST (`Asia/Kolkata`) schedules. Outbound **WhatsApp / DLT SMS / Push workers recheck active `consent_event` & `guardian_link` at send time** and default strictly to **neutral authenticated portal links (zero drug names, diagnoses, or lab values in notification payloads)** unless explicit direct-delivery consent exists.
  - **Home Monitoring Logs (GDM / Diabetes / Hypertension):** Patients submit Fasting/PP glucose, BP, and weight logs; threshold breaches (e.g., GDM fasting `> 95 mg/dL` or hypoglycemia `< 70 mg/dL`) surface in the Clinic Educator / Doctor triage queue.

### 8.5 Edge-Case Audit (Module 8)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **WebRTC Video Drops Mid-Consult on Rural 4G** | Consult aborted after payment; Doctor loses notes | Auto-reconnect + 1-tap Audio-only fallback + Doctor notes auto-save every `5s`; supports PSTN callback log without double billing |
| **Unverified Lab Report Visibility** | Patient panics over raw analyzer draft before Pathologist QC | `/api/v1/patient/*` strictly filters `status IN ('VERIFIED_LOCKED', 'AMENDED')` (with critical ack where applicable); pending tests show `"Processing"` |
| **Consent / Guardian Link Revoked While Reminders Queued** | Outbound worker sends stale reminder or exposes minor record after 18th birthday | `guardian_link` & `consent_event` are **re-resolved at both API read time and worker send time**; revoked/expired jobs cancel cleanly without sending |
| **Shared Family Mobile Exposes Private Adult Record** | Spouse/parent reads confidential consult without permission | Family linking requires per-adult OTP verification (`link_consent = GRANTED`) + `guardian_link` audit and allows independent unlink at any time |
| **Oversized / Malicious Pre-Visit Upload** | Server DoS or XSS via crafted SVG/HTML upload | Strict MIME magic-byte allowlist (`PDF`, `JPEG`, `PNG` only — no SVG), `10 MB` hard server cap (`<1 MB` client target), private object store with `<=300s` signed URLs |
| **Patient Misses Critical Adherence Alert** | Unnoticed hypoglycemia or missed insulin dose | Home log `<70 mg/dL` shows immediate red safety instructions (`15g fast-acting carb + recheck 15m + call clinic`) while alerting clinic staff |

---

## Module 9: Multi-Branch Admin, Analytics & Competitor Gap Matrix

### 9.1 Multi-Branch Tenancy, Central Masters & Cross-Branch Privacy

```mermaid
flowchart TD
  SA["Super Admin / Group HQ"] --> GM["Global Masters: Formulary, LOINC, ICD-10, TPA Panels"]
  SA --> B1["Branch A: GSTIN-1, HFR-1, INV-A, Razorpay-1"]
  SA --> B2["Branch B: GSTIN-2, HFR-2, INV-B, Razorpay-2"]
  GM --> B1
  GM --> B2
  B1 -.->|"Default Isolated PHI + RLS"| B2
  B1 -->|"Unlock ONLY via Active Check-In or 4h Break-Glass"| UHID["Unified Tenant UHID"]
  SA --> BI["Consolidated BI: RLS Aggregate Views + Audited Exports"]
```

### 9.2 Multi-Branch Governance & Executive Analytics

| Dimension | Architecture & Governance Rules | Edge-Case & Compliance Guardrail |
|---|---|---|
| **Server-Issued Branch Context & Legal Isolation** | Each `branch_id` maintains independent `GSTIN`, `State Code`, `HFR ID`, `Drug License`, `INV/CN` FY sequence, & PG account; server resolves `tenant_id`/`branch_id` from membership (never trusts client body/query; branch switch issues fresh session context) | PostgreSQL `FORCE RLS` (`app.tenant_id`, `app.branch_id`) prevents cross-branch leakage and illegal invoice series mixing |
| **Central Masters + Local Tariffs** | HQ pushes global Drug Formulary, Lab Test LOINC Master, & Corporate/TPA rate cards; branches override local consult/room tariffs within policy bounds | Prevents 5 different spellings of `"CBC"` or `"Metformin 500"` breaking group analytics |
| **Cross-Branch Patient Privacy** | Unified UHID (`SPD-26-...`) works across all branches, but **clinical notes remain branch-scoped by default** | Cross-branch EMR unlocks **strictly** upon active check-in at target branch OR `BREAK_GLASS` (4h TTL + reason + instant `clinic_admin` alert) |
| **Inter-Branch Stock Transfers** | Same-GSTIN intra-state transfers emit **Delivery Challan**; distinct-GSTIN / inter-state branch transfers emit **GST Stock Transfer Tax Invoice** | Transfer movements excluded from Consolidated Revenue BI so internal transfers never inflate top-line sales |
| **Command Center KPIs & Export Auth** | Live Wait Times, 90m Lab TAT %, BOR, ALOS, Doctor Payouts & Sec 194J TDS, TPA AR Aging (`30/60/90+`), `<=3/5` Sentiment Alerts | **`FORCE RLS` enforced on both source & aggregate/BI datasets**; every BI query & CSV/Tally export is server-authorized & logged to `audit_event`; zero KPI leakage to `/patient/*` or `/display/queue` |

### 9.3 Competitor Gap Matrix (Practo Ray vs. HealthPlix vs. Eka Care vs. Our Platform)

| Capability / Dimension | **Practo Ray** | **HealthPlix** | **Eka Care (Eka Doc)** | **Our Platform (Clinic OS)** |
|---|---|---|---|---|
| **Core Positioning** | Discovery marketplace + basic OPD calendar | Fast specialist OPD Rx engine (16+ specialties) | Cloud EMR + consumer PHR / ABDM-first app | **Progressive Full-Stack Clinic & Hospital OS** |
| **Marketplace Fee / Data Lock-in** | Per-booking fees + paid Pro listing pressure | Low/flat SaaS, doctor-centric | Consumer app ecosystem funnel | **Zero booking tax**; clinic owns 100% patient/WABA data |
| **Multi-Station Live Queue** | Basic appointment list | Doctor queue only | Basic token list | **Real-time SSE multi-station routing + allowlisted Lobby TV** |
| **IPD / Wards / MAR / OT** | Weak / Absent | Absent (OPD-only focus) | Very thin / referral-focused | **Full Bed State Machine, MAR, I&O, OT & Discharge** |
| **In-House Lab (LIS) & 90m TAT** | Basic lab order upload | External lab integration | Partner lab integrations | **ASTM/HL7v2 LIS bridge, barcode, 90m TAT & panic ack** |
| **Pharmacy (FEFO & Partial Return)** | Basic inventory | Absent / third-party | Basic stock | **Batch/FEFO, Schedule H1/X register, Quarantine returns** |
| **Indian GST & TallyPrime Sync** | Weak GST split / manual export | Basic OPD receipts | Basic billing | **>₹5k non-ICU 5% rule, Sec 194J TDS, Tally XML/JSON** |
| **TPA / NHCX Cashless Claims** | Absent | Absent | Limited | **NHCX FHIR R4 Pre-Auth/Claims + Split Cash+TPA** |
| **ABDM (M1–M3) & DPDP 2023** | Partial ABHA | ABDM enabled | Strong ABDM M1–M3 | **ABDM M1–M3 + DPDP VPC/72h Breach/Statutory Hold** |
| **Patient Front Door** | Practo consumer app required | WhatsApp Rx PDF | Eka consumer app required | **Zero-install `en`/`hi`/`mr` Web + Clinic WABA** |
| **AI Voice-to-Rx** | Absent | Clinical assist / CDS | Voice/AI Rx features | **Vernacular (`en`/`hi`/`mr`) Voice-to-SOAP w/ Human Sign-Off** |
| **Offline Local Clinic Resilience** | Cloud-dependent | Mobile cache | Cloud-dependent | **8h Enrolled-Device Lease + Retrospective Paper Mode** |

### 9.4 Edge-Case Audit (Module 9)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **Staff at Branch B Snooping on VIP Treated at Branch A** | Severe DPDP / privacy breach across chain | Cross-branch EMR query enforces active check-in at Branch B or logged `BREAK_GLASS` with immediate HQ Admin alert |
| **Doctor Works at 2 Branches with Different Fee Shares** | Wrong payout or Sec 194J TDS aggregation | Payout rules key on `(doctor_id, branch_id, effective_from)`; TDS ledger aggregates per `PAN` + Deductor `TAN` |
| **Inter-State Stock Transfer Treated as Retail Sale** | Distorted GSTR-1 & inflated branch P&L | Stock transfer ledger uses dedicated `TRANSFER_OUT` / `TRANSFER_IN` voucher types, excluded from clinic patient revenue |
| **Clinic Migrating Off Practo / HealthPlix** | Lost historical Rx/patients blocks switching | Self-serve CSV + PDF bulk importer maps legacy IDs to UHIDs, preserves `external_legacy_id`, and runs duplicate review |
| **Decommissioning / Closing a Branch** | Breaking historical GST invoices or 10y MLC retention | Branch transitions to `ARCHIVED_READONLY` (blocks new bookings/bills while preserving statutory audit, Tally, & DPDP access) |

---

## Module 10: Advanced Roadmap (AI Summaries, IoT Monitoring & Offline-First Sync)

### 10.1 AI Copilot, IoT Telemetry & Offline Edge Architecture

```mermaid
flowchart TB
  subgraph Edge["Clinic Local Edge (Enrolled Windows Bridge, 8h Lease)"]
    OFF["Encrypted SQLite WAL (OS Key Store)"] --> SYNC["Sync Agent + Version Conflict Detector"]
    IOT["BLE / USB / HL7 Bedside & CGM Gateway"] --> SYNC
    PRT["Local ESC/POS + A4 Print Spooler"]
  end
  subgraph Cloud["India-Region Cloud Core"]
    API["Authoritative Server API + Postgres RLS"]
    AI["De-Identified AI Summarizer / Pattern Engine"]
    RPM["CGM & ICU Telemetry Triage Engine"]
  end
  SYNC -->|"Outbound TLS + Edge Envelope + base_version"| API
  API -->|"De-identified Context"| AI
  AI -->|"Cited Drafts Only -> Doctor Review Gate"| API
  API --> RPM
```

### 10.2 AI Clinical Summaries & CDSCO SaMD Boundaries

| AI Capability | Inputs & Output | Regulatory & Safety Guardrail |
|---|---|---|
| **Pre-Visit Longitudinal Digest** | Synthesizes last 5 OPD/IPD encounters, active meds, allergies, & lab trends into a 5-bullet Doctor Cockpit brief | Every bullet embeds clickable `source_record_id` citations; unverified hallucinations cannot enter EMR |
| **Multilingual Patient Visit Summary** | Converts signed Doctor e-Rx & advice into plain-language `en`/`hi`/`mr` care sheet + red-flag checklist | Labeled `"Patient Comprehension Aid — Source of Truth is Signed Doctor e-Rx"`; never alters prescribed dosages |
| **Lab & CGM Pattern Copilot** | Flags nocturnal hypoglycemia patterns, post-prandial spikes, or progressive eGFR decline across visits | Strictly informational CDS — **never** autonomously prescribes, orders labs, or adjusts insulin doses (avoids autonomous SaMD breach) |
| **PHI Privacy in AI Inference** | Strips direct identifiers (`Name`, `Phone`, `ABHA`, `Address`) prior to LLM prompt assembly | Uses India-region / zero-data-retention inference endpoints governed by DPDP Data Processor DPA; AI/IoT ship as separately gated draft workflows (Sprint 12) |

### 10.3 IoT & Medical Device Monitoring Pipeline

- **Mandatory Source-Attribution & Review Metadata:** Every reading ingested from clinic-floor BLE/USB/TCP devices, CGM/glucometers, or IPD ICU HL7/MQTT monitors records immutable provenance: `{device_id, source_type, raw_reading_at, reviewed_by, reviewed_at, review_status}` (`UNVERIFIED_DEVICE_READING` -> `VERIFIED` / `REJECTED_ARTIFACT` by Nurse/Doctor before entering permanent clinical charts).
- **Clinic-Floor Vitals & POC Devices:** Local Edge Gateway ingests automated BP cuffs, SpO2 probes, digital scales, 12-lead ECG, and POC HbA1c/lipid analyzers -> buffers against active `token_id` -> requires Nurse/Doctor 1-tap `VERIFY`.
- **CGM & Chronic Remote Monitoring (RPM):** Ingests 14-day CGM exports (CSV/API) and Bluetooth glucometer logs -> computes **Time-in-Range (`70–180 mg/dL`)**, **Time-Below-Range (`<70`, `<54 mg/dL`)**, **GMI**, and **%CV**; auto-flags GDM fasting `> 95 mg/dL`, 1h PP `> 140 mg/dL`, or `< 70 mg/dL` into Educator/Doctor triage queue.
- **IPD ICU Telemetry:** HL7/MQTT adapter ingests bedside monitor streams, filtering transient sensor-disconnect artifacts (`SpO2 = 0` or lead-off spikes) before paging ward nurses.

### 10.4 Offline-First Local Clinic Sync & Downtime Mode

| Policy Rule | Permitted Offline (8h Shift Lease, 24h Ceiling) | Prohibited Offline (Server-Authoritative Only) |
|---|---|---|
| **Allowed Workstations** | **Clinic-managed Windows bridge + encrypted SQLite WAL** (per-device key in OS credential store, outbound TLS, device tombstone & key revocation) | Ordinary browser storage (`localStorage`/IndexedDB PHI), Service Worker URL caches, personal phones, public kiosks |
| **Edge Envelope & Ops** | Envelope `{device_id, lease_id, event_id, idempotency_key, base_version, occurred_at_device, schema_version, payload_ciphertext, payload_hash}`; drafts for demographics, vitals, unsigned RMO/Doctor notes, `TMP-<device-id>-<counter>` tokens, local print | Final e-Rx / Lab / Discharge sign-off (`LOCKED`), Pharmacy FEFO stock deduction, IPD bed allocation, finalized GST `INV`/`CN`, payment-success claims, ABDM/NHCX pushes |
| **Reconnect & Conflict** | Re-authenticates session & active `lease_id`; pushes outbox in serializable transaction checking `base_version` -> mismatch returns `409 Conflict` retaining both drafts | **Zero CRDT / zero silent Last-Write-Wins** on clinical, invoice, or inventory records |
| **Total Outage (>24h / Revoked)** | Expired/revoked lease denies reads/writes & retains encrypted drafts for controlled recovery; paper outage uses **Retrospective Entry Mode** (`occurred_at` + `captured_at` + reason) | Backdating immutable server audit timestamps or silent upload by a different user |

### 10.5 Edge-Case Audit (Module 10)

| Edge Case | Risk if Unhandled | Required System Mitigation |
|---|---|---|
| **AI Summary Hallucinates Penicillin Allergy or Wrong Dose** | Unsafe clinical decision based on unverified summary | Every AI summary item requires source citation link + `"AI Draft"` visual badge; never auto-populates `allergies` or `e-Rx` tables |
| **Detached CGM/SpO2 Sensor Sends `0` Reading** | Alert fatigue / false Code Blue alarm | Telemetry ingestion runs plausibility & persistence filter (e.g., 3 consecutive readings / probe-connected status) before paging ward |
| **Clinic Offline Beyond 24-Hour Retention Ceiling** | Stale un-synced drafts conflict severely with cloud state | Lease locks new offline clinical drafts at `24h`, switches clinic to **Retrospective Paper Mode** with mandatory Admin/Doctor reconciliation on restore |
| **Two Offline Tablets Edit Same Patient Draft** | Silent overwrite loses nurse vitals or doctor HPI | Server rejects stale `base_version` with `409 Conflict`, preserving both drafts side-by-side for clinician merge |
| **LLM Vendor Retains Clinical Prompts** | DPDP Act 2023 breach of cross-border/processor bounds | Mandatory PII scrubbing + contractual zero-retention India/compliant inference deployment |

---
