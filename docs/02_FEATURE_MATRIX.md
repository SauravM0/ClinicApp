# 02 Feature Matrix — Tiered Capability, RBAC, SLA & Acceptance Specification

> **Deployment Tiers (Aligned with 12-Sprint Roadmap in `docs/04_ROADMAP_TASKS.md`):**
> - **Tier 1 (Solo Clinic MVP — Sprints 1–4):** 1 branch, 1–2 doctors; Reception/3-step queue, OPD e-Rx, basic cash/UPI sandbox billing + GST split + print/PDF, neutral notifications, `audit_event`, ABDM M1 `LOCAL_CAPTURE` only (offline disabled until Sprint 5).
> - **Tier 2 (Polyclinic OS — Sprints 5–8):** 1–3 branches; Multi-station SSE queue, Lobby TV allowlist, Patient OTP portal + `guardian_link` + `consent_event`, Windows SQLite WAL offline bridge (`8h` lease), In-house Lab (90m TAT, ASTM/HL7v2) & Pharmacy (FEFO, H1, partial returns), ABDM M2 (gated), Tally daily summary export.
> - **Tier 3 (Enterprise Hospital — Sprints 9–12):** Multi-branch `FORCE RLS`, IPD wards/`bed_stay`/MAR/discharge, NHCX/TPA pre-auth & claims + split balances, Granular Tally/194J, Group BI/read replica, Legal Hold, separately gated AI/IoT draft workflows (Sprint 12).
>
> **Legend:** `Core` = Included out-of-box | `Config` = Feature-flagged / optional | `Enterprise` = Tier 3 / multi-branch / heavy infra | `Compliance-Req` = Legally/regulatorily gated

## Master Cross-Module Summary

| Module | Tier 1 (Solo MVP: S1–S4) | Tier 2 (Polyclinic: S5–S8) | Tier 3 (Enterprise: S9–S12) | Primary Regulatory Anchor |
|---|---|---|---|---|
| 1. Reception & Queue | 3-step queue, slot/walk-in, TMP/UHID | Multi-station SSE, allowlisted Lobby TV, WABA | Multi-branch call center, ER triage, kiosks | DPDP Notice, ABDM M1 `LOCAL_CAPTURE` |
| 2. Doctor OPD Console | e-Rx PDF, ICD-10, vitals, templates, addenda | Offline SQLite drafts (no offline sign), CDS, multi-lang | Specialty pathways, HPR e-Sign, ABDM HIP push | Telemedicine Guidelines 2020, Schedule H/H1/X |
| 3. IPD & Wards | — (Referral out) | Day-care observation beds | Full bed/`bed_stay` map, MAR, OT, decoupled discharge | CEA norms, `>₹5k` bed GST rule |
| 4. Pharmacy & Inventory | — (External Rx PDF; POS deferred S6) | Batch/FEFO, row locks, `stock_movement`, `return_inspection` | Central warehouse, ward indents, H1/X registers | Drugs & Cosmetics Act, GST 0/5/12/18% |
| 5. Lab & Diagnostics | — (External order/note; LIS deferred S6) | 90-min TAT, barcode, ASTM/HL7v2 dedupe, critical ack | RIS/PACS link, NABL QC, group lab analytics | NABL ISO 15189, PCPNDT (USG), BMW Rules |
| 6. Billing, GST & TPA | OPD cash/UPI sandbox, effective-dated GST, `INV`/`CN` | Package `package_component_allocation`, Tally `outbox_event` | IPD interim/final, split patient/claim balance, NHCX claims | GST Notif 12/2017, Sec 194J TDS, IRDAI/NHCX |
| 7. Compliance & Security | RBAC, `audit_event`, ABHA `LOCAL_CAPTURE` | ABDM M1/M2 (capability-gated), `consent_event`, `guardian_link` | ABDM M3 HIU, HSM/KEK envelope encryption, SIEM | DPDP Act 2023/Rules 2025, ABDM M1–M3 |
| 8. Patient Portal & App | Neutral notification + signed Rx PDF link | `/api/v1/patient/*` OTP portal, `guardian_link`, reminders | WebRTC teleconsult, ABHA PHR vault, CGM/IoT remote logs | Telemedicine 2020, DPDP Guardian VPC |
| 9. Multi-Branch & BI | Daily collection & OPD summary | Doctor productivity, TAT/SLA heatmaps, GST reports | Cross-branch `FORCE RLS`, consolidated P&L, HFR governance | Statutory retention & GST audit readiness |
| 10. Advanced Roadmap | — (Offline disabled until S5) | Enrolled Windows SQLite WAL bridge (`8h` lease) | Cited AI draft summaries, source-attributed IoT/CGM (S12) | CDSCO SaMD boundaries, Human-in-the-loop |

---

## Module 1: Reception, Front-Desk, Token Queue & Appointment Scheduling

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo Clinic) | Tier 2 (Polyclinic) | Tier 3 (Enterprise Hospital) | RBAC Roles |
|---|---|---|---|---|
| Walk-in & Phone Appointment Booking | `Core` | `Core` | `Core` | `reception`, `doctor`, `clinic_admin` |
| Fuzzy Duplicate Check + Manual UHID Merge | `Core` | `Core` | `Core` (Cross-Branch) | `reception` (detect), `clinic_admin` (merge) |
| ABDM M1 Scan & Share / Local Capture | `Core` (`LOCAL_CAPTURE` in S4) | `Core` (Gated Verified) | `Core` | `reception`, `patient` |
| Multi-Station Token Routing (Vitals/Lab/Allied) | — (3-step queue) | `Core` | `Core` | `reception`, `nurse`, `lab_tech`, `doctor` |
| Clinical/Travel Slot Blocks & Walk-in Buffer | `Config` | `Core` | `Core` | `clinic_admin`, `reception` |
| Emergency Triage (`STAT` Jump, Preserves Sequence) | `Core` (Clinician flag) | `Core` | `Core` (Full ER ESI/CTAS triage) | `doctor`, `nurse` (transition); `reception` (alert) |
| Lobby TV (`/display/queue` Allowlisted SSE) | — (Deferred S5) | `Core` | `Core` (Multi-zone displays) | System kiosk (short-lived ticket) |
| WhatsApp Cloud API + DLT SMS Outbox | `Config` (Neutral link) | `Core` (Auto templates) | `Core` (Multi-WABA / IVR) | `clinic_admin` (config), System worker |
| Central Call Center & Doctor Leave Cascade | — | `Config` | `Enterprise` | `reception`, `clinic_admin`, `super_admin` |
| Enrolled-Device Offline Queue Drafts (8h Lease) | — (Disabled until S5) | `Core` | `Core` | `reception` |

### SLAs, Limits & Acceptance Criteria

- **Queue SSE Propagation Latency:** `< 2,000 ms` from `POST /queue/{id}/transitions` to Lobby TV & Station Workbenches; reconnect uses event cursor with fresh snapshot gap recovery.
- **Check-In Throughput:** Walk-in repeat patient check-in `< 20 seconds` (keyboard-first search by `phone_hmac` / UHID / ABHA); new patient `< 60 seconds`.
- **Zero-PHI Lobby Rule:** Automated test verifies `/display/queue` payload allows **only `token_number`, `station`, `coarse_state`** (zero `full_name`, `initials`, `phone`, `abha_number`, `diagnosis`) and requires valid short-lived channel ticket `(tenant, branch, board, expiry)`.
- **Idempotency & Offline Reconciliation:** Duplicate `POST /appointments` or `POST /queue/check-ins` with identical `Idempotency-Key` returns original response (`200/201`) with zero duplicate rows; offline `TMP-<device-id>-<counter>` commits `{device_id, lease_id, event_id, idempotency_key}` prior to canonical UHID/token allocation and retains alias audit.
- **Missed-Token Policy:** 2 recalls (`3m` interval) -> `SKIPPED`; max `2` reinstatements per session; `+30m` session cutoff -> `NO_SHOW`.

## Module 2: Doctor OPD Console

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo Clinic) | Tier 2 (Polyclinic) | Tier 3 (Enterprise Hospital) | RBAC Roles |
|---|---|---|---|---|
| Vitals Pad + Auto-BMI + Critical Vital Alerts | `Core` | `Core` | `Core` | `nurse`, `rmo`, `doctor` |
| Persistent Safety Banner (Allergy/Pregnancy/eGFR) | `Core` | `Core` | `Core` | `doctor`, `nurse`, `pharmacist` (allergy view) |
| RMO / Nurse Pre-Assessment Draft Handoff | — | `Core` | `Core` | `rmo`, `nurse` (draft), `doctor` (review/sign) |
| Specialty SOAP Templates & 1-Tap Repeat Rx | `Core` | `Core` | `Core` | `doctor` |
| Dual-Coded Diagnosis (ICD-10 + SNOMED-CT) | `Core` (ICD-10) | `Core` (ICD-10 + SNOMED) | `Core` | `doctor` |
| Multilingual Dosage Pictogram Rx (`en`/`hi`/`mr`) | `Core` | `Core` | `Core` | `doctor` (sign), `patient` (view) |
| CDS Checks (Allergy, Drug-Drug, Pregnancy, eGFR) | `Core` (Allergy + Sched X) | `Core` (Full CDS) | `Core` (Custom ruleset) | `doctor` |
| Teleconsult Schedule X / NDPS Hard Block | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | Server-enforced |
| Voice-to-SOAP / Voice-to-Rx AI Draft (`en`/`hi`/`mr`) | `Config` | `Config` | `Enterprise` | `doctor` |
| Append-Only Versioned Addendums + SHA-256 Lock | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | `doctor` |
| Offline Draft Sync (Windows SQLite Bridge, 8h Lease) | — (Disabled until S5) | `Core` | `Core` | `doctor`, `rmo`, `nurse` |
| Offline-Bundled Noto Devanagari PDF Worker | `Core` | `Core` | `Core` | System worker |

### SLAs, Limits & Acceptance Criteria

- **Repeat Rx Speed Target:** `< 60 seconds` from opening token to signed e-Rx PDF generation.
- **PDF Rendering SLA:** `< 2,500 ms` per A4/A5 Devanagari PDF without external internet access (verified with network-off sandbox test).
- **Prescribing & Offline Sign Gate:** `nurse`, `rmo` (without verified NMC Reg No.), `reception`, and `pharmacist` receive `403 Forbidden` on `POST /encounters/{id}/sign`. Offline drafts cannot sign locally; reconnect requires server re-authorization of signer `nmc_reg_no` + active `lease_id` + live CDS re-check + manual online sign click (`If-Match`/`base_version` mismatch returns `409 Conflict` retaining both drafts).
- **Immutability Test:** Direct `PATCH`/`PUT` on a `LOCKED` `clinical_document_version` returns `409 Conflict`; post-sign updates succeed only via `POST /encounters/{id}/addendums` while preserving signer credential snapshot.

## Module 3: IPD (In-Patient Department), Bed/Ward Management, Nursing Charts & Discharge Summaries

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo Clinic) | Tier 2 (Polyclinic) | Tier 3 (Enterprise Hospital) | RBAC Roles |
|---|---|---|---|---|
| Daycare / Observation Bed Tracking | — | `Config` | `Core` | `reception`, `nurse`, `doctor` |
| Ward/Floor/Bed Hierarchy & Live Bed Board | — | — | `Core` | `reception`, `nurse`, `clinic_admin` |
| Atomic Bed Allocation, Reservation & Transfers | — | — | `Core` | `reception`, `nurse`, `billing` |
| Bed-Day GST Split (`ICU` Exempt vs `>₹5k` 5%) | — | — | `Compliance-Req` | System billing engine |
| Nursing MAR (5-Rights) + Shift Vitals & I&O Chart | — | — | `Core` | `nurse`, `doctor` (orders/review) |
| Ward Pharmacy Indents & Return Reconciliation | — | — | `Core` | `nurse`, `pharmacist`, `billing` |
| OT Scheduling, WHO Checklist & Implant Trace | — | — | `Enterprise` | `doctor`, `nurse`, `clinic_admin` |
| Structured Discharge Summary (FHIR R4) + LAMA/Death | — | — | `Core` | `doctor` (sign), `nurse` (prep) |
| Decoupled Clinical Discharge vs Gate-Pass Clearance | — | — | `Core` | `doctor` (clinical), `billing`/`pharmacist`/`nurse` (gate) |
| MLC Retention Hold (+10y / Litigation) | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | `doctor`, `clinic_admin` |

### SLAs, Limits & Acceptance Criteria

- **Bed Collision & Atomic Transfer:** Concurrent `POST /admissions` targeting the same `bed_id` yields one `201 Created` and one `409 Conflict` enforced by partial unique index `bed_stay (bed_id) WHERE ended_at_utc IS NULL`. `POST /admissions/{id}/transfers` closes prior `bed_stay` and opens next `bed_stay` in one transaction at exact UTC instant, deduplicating same-IST-day boundary overlaps.
- **Mid-Stay GST & Snapshot Integrity:** Fixture verifying 2 days ICU (`₹12,000/day`) + 2 days Deluxe (`₹6,000/day`) + 1 day General (`₹3,000/day`) calculates 5% GST **strictly** on the `₹12,000` Deluxe subtotal (`₹600` tax) and `₹0` on ICU, General, Labs, and IPD consumables; mid-stay tariff/tax changes never rewrite prior `bed_stay` snapshots or interim invoices.
- **Decoupled Clinical Discharge & Integrity:** `CLINICALLY_DISCHARGED` succeeds cleanly while `financial_status` remains `TPA_PENDING` / `PENDING_SETTLEMENT` (never releasing unpaid balance). Finalized `DischargeSummary` mutates only via append-only addendums + updated FHIR `DischargeSummaryRecord`.

## Module 4: Pharmacy & Inventory Management

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo MVP: S1–S4) | Tier 2 (Polyclinic: S5–S8) | Tier 3 (Enterprise Hospital: S9–S12) | RBAC Roles |
|---|---|---|---|---|
| e-Rx Queue + Retail OTC POS Billing | — (Deferred S6) | `Core` | `Core` | `pharmacist`, `clinic_admin` |
| Batch & Expiry Tracking + 90/60/30d Alerts | — (Deferred S6) | `Core` | `Core` | `pharmacist`, `clinic_admin` |
| Automated FEFO Batch Picker + Expired Block | — (Deferred S6) | `Core` | `Core` | `pharmacist` (System enforced) |
| Strip-to-Tablet UOM Conversion & Multi-MRP Split | — (Deferred S6) | `Core` | `Core` | `pharmacist` |
| Pharmacist CDS (Allergy/DDI/LASA/Renal Alerts) | — (Deferred S6) | `Core` | `Core` | `pharmacist`, `doctor` |
| Schedule H1 / X Mandatory Digital Register | — (Deferred S6) | `Compliance-Req` | `Compliance-Req` | `pharmacist`, `clinic_admin` |
| Partial Returns (`return_inspection` + `CN` + Quarantine) | — (Deferred S6) | `Core` | `Core` | `pharmacist`, `billing`, `clinic_admin` |
| Purchase Orders, GRN & Supplier GSTIN Ledger | — (Deferred S6) | `Core` | `Core` | `pharmacist`, `clinic_admin` |
| IPD Ward Indents & Composite 0% GST Billing | — | — | `Core` | `nurse`, `pharmacist`, `billing` |
| Central Warehouse & Inter-Branch Stock Transfers | — | — | `Enterprise` | `super_admin`, `pharmacist` |

### SLAs, Limits & Acceptance Criteria

- **Expired Batch Guard:** Attempting to dispense a batch with `expiry_date < today_ist` returns `422 Unprocessable Entity` (`ERR_BATCH_EXPIRED`) with zero override bypass for expired goods.
- **Row-Level Concurrency & Append-Only Movements:** Two parallel `POST /prescriptions/{id}/dispense` calls for 1 remaining unit lock only targeted `pharmacy_batch` rows (without blocking unrelated lots/SKUs), write append-only `stock_movement` rows, and yield one `200 OK` and one `409 Conflict` (`INSUFFICIENT_STOCK`); repeat `Idempotency-Key` is a strict no-op.
- **Return Inspection & Exact Paise Integrity:** `POST /pharmacy/returns` rejects excess return qty (`422`), enforces `return_inspection` (unopened restores original `batch_id`; opened routes to `quarantine`), credits **exact original `dispense_line`/`invoice_line` net + GST paise**, and makes repeat `Idempotency-Key` a no-op.

## Module 5: Lab & Diagnostics (LIS / RIS)

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo MVP: S1–S4) | Tier 2 (Polyclinic: S5–S8) | Tier 3 (Enterprise Hospital: S9–S12) | RBAC Roles |
|---|---|---|---|---|
| Lab / Radiology Order & Prep Instructions | `Config` (Clinical note) | `Core` (In-house + Ext) | `Core` | `doctor`, `reception` |
| Sample Barcode Print & Phlebotomy Worklist | — (Deferred S6) | `Core` | `Core` | `lab_tech`, `nurse` |
| Configurable TAT SLA Board (90m / STAT / Alerts) | — (Deferred S6) | `Core` | `Core` | `lab_tech`, `clinic_admin` |
| Sample Rejection & Zero-Rebill Recollect Flow | — (Deferred S6) | `Core` | `Core` | `lab_tech`, `reception` |
| Bidirectional LIS Bridge (ASTM/HL7v2 + Hash Dedupe) | — (Deferred S6) | `Core` | `Core` | `lab_tech`, System bridge |
| Age/Gender/Pregnancy Ref Ranges + Delta Checks | — (Deferred S6) | `Core` | `Core` | `lab_tech`, `doctor` |
| Critical / Panic Value Escalation & Read-Back Log | — (Deferred S6) | `Core` | `Core` | `lab_tech`, `doctor`, `nurse` |
| Pathologist / Radiologist Sign-Off + Automated PDF | — (Deferred S6) | `Core` (Generate) | `Core` | `doctor` / `lab_verifier` (sign) |
| RIS Modality Worklist + DICOM/PACS Viewer Link | — | `Config` | `Enterprise` | `lab_tech`, `doctor` |
| PCPNDT Form F Capture + 2y / Litigation Lock | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | `doctor`, `clinic_admin` |

### SLAs, Limits & Acceptance Criteria

- **TAT Alerting Accuracy:** Sample collected at `t0` with `tat_target_minutes = 90` emits SSE `TAT_AMBER` at `t0 + 67.5m` (75%) and `TAT_RED` at `t0 + 81m` (90%) via `worker.ts`.
- **Analyzer Dedupe & Quarantine:** `inbox_event` deduplicates `(analyzer_id, message_id)`: identical `payload_hash` replay is a no-op; mismatched `payload_hash` or orphan barcode routes to `LIS_QUARANTINE`.
- **RBAC Sign-Off & Critical Ack Gate:** `lab_tech` calling `POST /lab/results/{id}/verify` receives `403 Forbidden`. A `CRITICAL_HIGH` result blocks Patient Portal/WhatsApp publish and `/api/v1/patient/*` reads until verified AND `POST /lab/results/{id}/critical-ack` logs `critical_ack` (`value`, `acknowledged_at_utc`, `recipient_id`, `action_or_bypass_note`) or escalation timer triggers configurable fallback.

## Module 6: Billing, GST Compliance & TPA/Insurance Claims

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo MVP: S1–S4) | Tier 2 (Polyclinic: S5–S8) | Tier 3 (Enterprise Hospital: S9–S12) | RBAC Roles |
|---|---|---|---|---|
| Sequential GST Invoices & Credit Notes (`INV`/`CN`) | `Core` | `Core` | `Core` | `reception`, `billing`, `pharmacist` |
| Effective-Dated GST Engine (`tax_rule` + `>₹5k` IPD) | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | `clinic_admin` (config), System engine |
| Split Tender (Cash + UPI QR/UTR + Card + Advance) | `Core` (Cash/UPI sandbox) | `Core` | `Core` | `reception`, `billing`, `pharmacist` |
| Razorpay / PhonePe PG `inbox_event` + Shift Close | `Core` (Sandbox) | `Core` | `Core` | `billing`, `clinic_admin` |
| RBAC Discount Caps & Admin-Approved Refunds | `Core` | `Core` | `Core` | `billing` (<=10%), `clinic_admin` (>10%/refund) |
| Package Unbundling (`package_component_allocation`) | — | `Core` | `Core` | `clinic_admin`, `billing` |
| IPD Interim Bills + Independent Claim/Patient Balance | — | — | `Core` | `billing`, `clinic_admin` |
| NHCX FHIR R4 Pre-Auth, Query, Enhancement & Reversal | — | `Config` (Gated) | `Enterprise` | `billing`, `doctor` (query notes) |
| Legacy TPA / PM-JAY / CGHS Claim Packet + AR Aging | — | — | `Core` | `billing`, `clinic_admin` |
| Doctor Payouts (Sec 194J TDS) & Tally `outbox_event` | — (Deferred S7) | `Core` (Daily S7) | `Core` (Granular S10) | `clinic_admin`, `billing`, `doctor` (own) |

### SLAs, Limits & Acceptance Criteria

- **Integer Arithmetic & Dual-Balance Invariant:** Zero floating-point currency math; `sum(line_taxable_paise + line_gst_paise) == invoice_total_paise == sum(payment_allocation_paise) + patient_balance_paise + claim_balance_paise`, with `payment_allocation <= invoice_due`.
- **GST, Package & Claim Reversal Verification:** Automated fixtures validate OPD consult (0%, SAC 999311/999312), OPD pharmacy mixed 0%/5%/12%/18%, IPD ICU (0%), IPD `>₹5,000` Non-ICU `bed_stay` (5% no ITC), `package_component_allocation` splits, Credit Note tax reversals, and post-settlement TPA clawbacks restoring `patient_balance_paise` or issuing audited `CN` + Sec 194J TDS reversal.
- **Outbox & Webhook Integrity:** `TALLY_EXPORT` `outbox_event` generates balanced Debit == Credit TallyPrime XML idempotently; `inbox_event` validates raw-body HMAC + timestamp window + amount/currency/ref and quarantines mismatches.

## Module 7: Indian Healthcare Compliance & Security

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo MVP: S1–S4) | Tier 2 (Polyclinic: S5–S8) | Tier 3 (Enterprise Hospital: S9–S12) | RBAC Roles |
|---|---|---|---|---|
| Server-Enforced `FORCE RLS` Tenant/Branch RBAC & MFA | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | `clinic_admin`, `super_admin` |
| Append-Only Hash-Chained `audit_event` (>=1y WORM) | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | `clinic_admin`, `super_admin` |
| ABDM M1 (ABHA `LOCAL_CAPTURE` vs Verified Scan & Share) | `Core` (`LOCAL_CAPTURE`) | `Core` (Gated Verified) | `Core` | `reception`, `patient` |
| ABDM M2 (HIP Care Context + Fidelius FHIR R4) | — (Deferred S7) | `Core` (Capability-gated) | `Core` | System HIP service, `doctor` |
| ABDM M3 (HIU Consent Request & External Viewer) | — | `Config` (Gated) | `Enterprise` | `doctor` |
| DPDP Multilingual `consent_event` + Withdrawal | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | `patient`, `reception`, `clinic_admin` |
| Minor `<18y` `guardian_link` Verifiable Parental Consent | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | `patient` (guardian), `reception` |
| Statutory `retention_policy` Hold (OPD 5y / PCPNDT 2y / MLC 10y) | `Compliance-Req` | `Compliance-Req` | `Compliance-Req` | `clinic_admin`, System lock |
| Envelope Encryption (`AES-256-GCM` + AAD) + HMAC Blind Index | `Core` | `Core` | `Enterprise` (BYOK/HSM) | System security layer |
| DPDP 72h / CERT-In 6h Breach Export Runbook | `Core` | `Core` | `Enterprise` | `clinic_admin`, `super_admin` |

### SLAs, Limits & Acceptance Criteria

- **Capability & Certification Gate:** Adapter capability registry (`LOCAL_CAPTURE`, `SANDBOX_VALIDATED`, `PRODUCTION_CERTIFIED`) blocks live ABDM/NHCX calls unless HFR/HPR verification provenance, NHA onboarding, and sandbox/profile evidence are active.
- **Fidelius & NRCeS Validation:** Automated tests validate Curve25519 + HKDF-SHA256 + AES-256-GCM against official ABDM Fidelius vectors and verify NRCeS v6.5.0 FHIR R4 profiles (rejecting/quarantining invalid outbound bundles; M3 verifies consent signature, expiry, and permitted actors before decrypt).
- **Cross-Tenant & Immutable Audit Isolation:** Negative PostgreSQL RLS tests prove JWT scoped to `tenant_A`/`branch_1` receives `403`/`404` on any `tenant_B` or `branch_2` resource; DB app role receives permission denied on `UPDATE`/`DELETE` to `audit_event`.

## Module 8: Patient Portal & Mobile App

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo MVP: S1–S4) | Tier 2 (Polyclinic: S5–S8) | Tier 3 (Enterprise Hospital: S9–S12) | RBAC Roles |
|---|---|---|---|---|
| Neutral Notification + Signed Rx PDF Link | `Core` (S4) | `Core` | `Core` | `patient`, System worker |
| Zero-Install Mobile Web (`/patient/*`, `en`/`hi`/`mr`) | — (Deferred S5) | `Core` | `Core` | `patient` |
| Rate-Limited OTP/ABHA + `guardian_link` Switcher | — (Deferred S5) | `Core` | `Core` | `patient` (guardian VPC for `<18y`) |
| Live Token Tracker & Pre-Visit Report Upload (`<=10 MB`) | — (Deferred S5) | `Core` | `Core` | `patient`, `doctor` (view uploads) |
| Verified Medical Records Vault (Rx, Lab, Bills) | — (Deferred S5) | `Core` | `Core` | `patient` |
| Browser WebRTC Teleconsult + Audio Fallback | — | `Config` | `Core` | `doctor`, `patient` |
| Multilingual Medicine Reminders & Refill Nudges | — | `Core` | `Core` | `patient`, System scheduler |
| Chronic Home Logs (GDM/Glucose/BP) + Clinic Triage | — | `Core` | `Core` | `patient`, `educator`, `doctor` |
| DPDP Self-Service Consent & Erasure Portal | — (Deferred S5) | `Core` | `Core` | `patient` |
| Optional Branded TWA / Play Store App Wrapper | — | `Config` | `Enterprise` | `patient` |

### SLAs, Limits & Acceptance Criteria

- **Low-Bandwidth Page Budget & Upload Caps:** Initial `/patient` portal shell `< 250 KB` gzipped (`< 3s` on simulated 3G `750 kbps`); pre-visit uploads target `< 1 MB` client compression with a `10 MB` hard server cap (`PDF`/`JPEG`/`PNG` magic-byte verified).
- **Read/Send-Time Auth & Neutral Notifications:** Every `/api/v1/patient/*` read and outbound notification worker job re-resolves `guardian_link` (`revoked_at`, `valid_from/to`, 18th birthday transition) and `consent_event` at read/send time; default outbound alerts carry neutral authenticated links only (zero drug names, diagnoses, or lab values).
- **Privacy Filter & Teleconsult Gate:** `GET /api/v1/patient/lab-reports` returns zero `DRAFT` or unacknowledged-critical records (`<= 300s` signed URLs); joining a `TELECONSULT` room requires `teleconsult_consent = true` and blocks Schedule X drugs.

## Module 9: Multi-Branch Admin, Analytics & Competitor Gap Matrix

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo Clinic) | Tier 2 (Polyclinic) | Tier 3 (Enterprise Hospital) | RBAC Roles |
|---|---|---|---|---|
| Daily Collections & OPD Summary Dashboard | `Core` | `Core` | `Core` | `clinic_admin`, `billing` |
| Station Wait-Time & 90m Lab TAT SLA Analytics | — | `Core` | `Core` | `clinic_admin`, `super_admin` |
| Patient Sentiment (`<=3/5`) & Missed-Call Recovery | `Config` | `Core` | `Core` | `clinic_admin`, `reception` |
| Doctor Productivity & Sec 194J TDS Payout Reports | `Config` | `Core` | `Core` | `clinic_admin`, `doctor` (own) |
| Multi-Branch Org Hierarchy (Distinct GSTIN/HFR) | — | `Config` (up to 3) | `Enterprise` | `super_admin` |
| Global Formulary / LOINC / TPA Master Sync | — | — | `Enterprise` | `super_admin` |
| Cross-Branch UHID + Check-In/Break-Glass Isolation | — | — | `Enterprise` | `super_admin`, `doctor` |
| Inter-Branch Stock Transfer (Challan / IGST) | — | — | `Enterprise` | `super_admin`, `pharmacist` |
| Consolidated Group P&L, BOR, ALOS & TPA AR BI | — | — | `Enterprise` | `super_admin`, `clinic_admin` |
| Legacy Competitor Migration Importer (CSV/PDF) | — (Deferred S12) | — (Deferred S12) | `Enterprise` (S12) | `clinic_admin`, `super_admin` |

### SLAs, Limits & Acceptance Criteria

- **BI Query & RLS Isolation:** Analytics dashboards run against read-replicas / pre-aggregated materialized views protected by PostgreSQL **`FORCE ROW LEVEL SECURITY` (`app.tenant_id`, `app.branch_id`)** on both source and aggregate datasets (`p95 < 250 ms` without degrading live OPD/POS).
- **Server Branch Context & Negative Auth:** `branch_id` is resolved strictly from server-issued session context (switching branches mints a new session context). Unauthenticated, `patient`, or `Branch B` staff tokens querying `Branch A` analytics/exports or cross-branch EMR (without active visit or 4h audited `BREAK_GLASS`) receive `403 Forbidden`; every authorized BI export writes an `audit_event`.
- **Transfer Accounting:** Inter-branch pharmacy transfer changes `branch_stock` balances cleanly while contributing `₹0` to consolidated patient clinical revenue.

## Module 10: Advanced Roadmap (AI Summaries, IoT Monitoring & Offline-First Sync)

### Feature Tier Matrix

| Feature / Capability | Tier 1 (Solo MVP: S1–S4) | Tier 2 (Polyclinic: S5–S8) | Tier 3 (Enterprise Hospital: S9–S12) | RBAC Roles |
|---|---|---|---|---|
| Offline Enrolled Windows SQLite WAL Bridge (8h Lease) | — (Disabled until S5) | `Core` (S5) | `Core` | `reception`, `nurse`, `doctor` |
| Retrospective Paper Entry Mode (Dual Timestamps) | `Core` | `Core` | `Core` | `reception`, `doctor`, `clinic_admin` |
| Local ESC/POS Thermal & A4 Print Spool Bridge | `Core` | `Core` | `Core` | `reception`, `pharmacist`, `billing` |
| AI Longitudinal Pre-Visit Summary (Cited Drafts) | — | — | `Enterprise` (S12 gated) | `doctor` |
| AI Vernacular Patient Comprehension Aid (`en`/`hi`/`mr`) | — | — | `Enterprise` (S12 gated) | `doctor` (approve), `patient` (view) |
| CGM / Glucometer Import + TIR & GDM Alert Queue | — | `Config` | `Enterprise` (S12 gated) | `educator`, `doctor`, `patient` |
| Clinic-Floor BLE/USB Vitals Device Gateway | — | — | `Enterprise` (S12 gated) | `nurse`, `rmo` |
| IPD ICU Bedside HL7/MQTT Telemetry Stream | — | — | `Enterprise` (S12 gated) | `nurse`, `doctor` |

### SLAs, Limits & Acceptance Criteria

- **AI Citation & Safety Gate:** Automated evaluation verifies `100%` of AI longitudinal bullets contain valid `source_record_id` links, PII is stripped prior to inference, and zero direct writes occur to `LOCKED` clinical tables without explicit `doctor` sign-off.
- **Offline Boundary & Conflict Integrity:** Unenrolled browsers or `localStorage`/IndexedDB caches are forbidden for clinical PHI; enrolled Windows SQLite WAL bridge enforces `8h` lease / `24h` draft ceiling, device tombstone/key revocation, and optimistic `base_version` (`409 Conflict` retaining both drafts; zero CRDT/LWW).
- **Device Source-Attribution & Review Gate:** Every clinic BLE/USB, CGM, and ICU HL7/MQTT reading records `{device_id, source_type, raw_reading_at, reviewed_by, reviewed_at, review_status}` and cannot promote from `UNVERIFIED_DEVICE_READING` into permanent clinical charts without clinician `VERIFY`.
