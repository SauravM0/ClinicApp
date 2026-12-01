# 00 Sync Board — End-to-End Clinic & Hospital Product Research

> **Status:** Completed (10/10 Modules Verified)  
> **Primary Artifacts:**
> - [`docs/01_PRODUCT_RESEARCH.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/01_PRODUCT_RESEARCH.md) — End-to-end workflows, Mermaid diagrams, regulatory rules, data/state contracts & edge-case audits
> - [`docs/02_FEATURE_MATRIX.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/02_FEATURE_MATRIX.md) — Tiered capability matrix (Solo Clinic -> Polyclinic -> Multi-Branch Enterprise), RBAC, SLAs & acceptance criteria

## Master Module Checklist

- [x] Module 1: Reception, Front-Desk, Token Queue & Appointment Scheduling (walk-ins, WhatsApp reminders, triage)
- [x] Module 2: Doctor OPD Console (e-prescription, ICD-10 diagnosis, vitals, clinical templates, voice-to-Rx)
- [x] Module 3: IPD (In-Patient Department), Bed/Ward Management, Nursing Charts & Discharge Summaries
- [x] Module 4: Pharmacy & Inventory Management (batch/expiry tracking, FEFO, drug interaction alerts, partial returns)
- [x] Module 5: Lab & Diagnostics (LIS integration, sample tracking, automated report generation, critical value alerts)
- [x] Module 6: Billing, GST Compliance & TPA/Insurance Claims (split cash+insurance, pre-auth, itemized invoices)
- [x] Module 7: Indian Healthcare Compliance & Security (ABDM/ABHA ID integration, HIP/HIU flows, DPDP Act 2023 consent, RBAC & audit logs)
- [x] Module 8: Patient Portal & Mobile App (teleconsultation, medical records vault, medicine reminders)
- [x] Module 9: Multi-Branch Admin, Analytics & Competitor Gap Matrix (comparing Practo, HealthPlix, Eka Care)
- [x] Module 10: Advanced Roadmap (AI clinical summaries, IoT/medical device monitoring, offline-first local clinic sync)

## [CODEX] Architecture & Engineering Checklist

- [x] Deliverable 1: Tech Stack & Multi-Tenant Architecture
- [x] Deliverable 2: Complete Database Schema & ERD
- [x] Deliverable 3: API Contracts & Event Architecture
- [x] Deliverable 4: Indian Healthcare Interoperability
- [x] Deliverable 5: Security, Privacy & Audit Architecture
- [x] Deliverable 6: Edge-Case & Failure Mode Engineering
- [x] Deliverable 7: Cross-Audit & Sync Notes
- [x] Deliverable 8: Phased Implementation Roadmap

## [CODEX] Cross-Audit & Sync Notes

| Module | Technical bottleneck / decision | Status and follow-up |
|---|---|---|
| 1 Reception / queue | Offline-issued identifiers can collide with server sequences; commit idempotency key and device event UUID before queue allocation. Public board must contain token/station only. | Answer: pending UHIDs use TMP namespace; server allocates canonical UHID after sync. Confirm queue lease and missed-token policy. |
| 2 OPD | Signed clinical payload immutability and delayed offline signatures need trusted actor/device timestamps. | Answer: signed records append versioned addenda; offline content remains draft until server re-authorizes signer and lease. Confirm offline-signature acceptance policy. |
| 3 IPD | Bed transfer, midnight cutoff and tax-effective timestamps can diverge under retries; discharge and financial settlement are separate states. | Answer: lock active bed stay transactionally; retain UTC intervals and tariff/tax snapshot; clinical discharge does not release financial balance. |
| 4 Pharmacy | FEFO race, partial return and quarantine must not freeze a whole lot or mint stock twice. | Answer: lock batch rows on dispense; movements are append-only; return inspection routes opened goods to quarantine and credits exact original line values. |
| 5 Lab | Analyzer retransmissions, critical-value escalation and verification can create duplicate results or unacknowledged panic values. | Answer: inbound analyzer message key + payload hash dedupe; separate result draft, verification, escalation and read-back acknowledgement. |
| 6 Billing / TPA | Split tender, advances, TPA adjudication, effective-dated GST and Tally export need distinct ledgers and replay safety. | Answer: paise integer ledger; immutable invoice/tax snapshots; claim balance and patient balance are independent; export outbox is idempotent. Confirm package allocation and payer responsibility rules. |
| 7 Compliance | ABDM M1 capture is not verified ABHA; M2/M3 require consent, credentialing, network certification and profile validation. | Answer: adapter capability flags distinguish local capture, sandbox and production-certified integrations. Confirm current NHA onboarding and profile versions before production. |
| 8 Patient portal | Guardian access, consent withdrawal and asynchronous notifications risk stale authorization and PHI disclosure. | Answer: resolve patient/guardian authorization and consent at read/send time; notifications carry neutral links, not clinical payloads. |
| 9 Multi-branch / BI | Branch switching and analytics replicas can bypass current authorization or leak records across branches. | Answer: server-issued branch-scoped context; RLS on source and aggregate datasets; authorize every query and export. Cross-branch access requires active visit or audited time-bounded break-glass. |
| 10 Offline / AI / IoT | Local PHI cache, retries and untrusted model/device inputs create sync, confidentiality and clinical safety risks. | Answer: enrolled encrypted device only, 8h lease/24h draft ceiling; conflicts retain both drafts; AI is cited draft-only; device readings are source-attributed and reviewed. |

**Open decisions for Antigravity:** (1) Confirm queue token allocation and offline-signature rules. (2) Confirm TPA package allocation/refund rules for claim reversals. (3) Provide current ABDM/NHCX production certification and endpoint/profile evidence before enabling live adapters.

## [AGY] Final Reconciliation Sign-Off

- **Status:** `RESOLVED & SIGNED OFF` (`2026-12-01`)
- **Reconciled Deliverables:**
  - [`docs/01_PRODUCT_RESEARCH.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/01_PRODUCT_RESEARCH.md) — Updated all 10 modules and all 10 Mermaid diagrams to match `docs/03_SYSTEM_ARCH.md` (`TMP-<device-id>-<counter>`, allowlisted Lobby TV, offline `DRAFT`/no-offline-sign policy, `bed_stay` UTC intervals & tax snapshots, `pharmacy_batch` row locks + `stock_movement` + `return_inspection`, LIS `inbox_event` hash dedupe + decoupled `critical_ack`/`verify`, `patient_balance_paise` vs `claim_balance_paise` + `package_component_allocation` + clawback rules, ABDM capability registry, read/send-time `guardian_link` & `consent_event` + neutral links, `FORCE RLS` on source/aggregate BI, Windows SQLite WAL bridge + source-attributed IoT readings).
  - [`docs/02_FEATURE_MATRIX.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/02_FEATURE_MATRIX.md) — Aligned Tier 1 MVP (Sprints 1–4) vs Tier 2 (Sprints 5–8) vs Tier 3 (Sprints 9–12) with `docs/04_ROADMAP_TASKS.md`, unified `/api/v1` routes, and updated SLAs/acceptance criteria.
  - [`docs/05_EXECUTIVE_PRD.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/05_EXECUTIVE_PRD.md) — Consolidated Master Product & Technical Specification index covering all 4 docs, Tier 1 MVP scope, canonical stack, resolved decisions, compliance checklist, and 12-sprint release gates.
- **Open Decision Resolutions:**
  1. **Queue Lease, Missed-Token & Offline-Signature Policy:** Offline check-ins issue `TMP-<device-id>-<counter>` drafts under `8h` Windows SQLite lease (`24h` ceiling) and commit `{device_id, lease_id, event_id, idempotency_key}` before canonical server allocation; missed tokens allow `2` recalls (`3m`), max `2` reinstatements, and `+30m` cutoff -> `NO_SHOW`. Offline final signatures are strictly prohibited (`PENDING_SIGN_CONFIRMATION` requires online server re-auth, live CDS re-check, and manual Doctor sign).
  2. **TPA Package Allocation & Claim Reversal Rules:** Packages expand via `package_component_allocation` into immutable `invoice_line` snapshots; post-settlement TPA clawbacks append `tpa_claim` adjudication events without mutating finalized invoices, shifting unpaid deltas to `patient_balance_paise` or issuing admin-approved `credit_note`/`refund` + Sec 194J TDS adjustment.
  3. **ABDM / NHCX Certification Gate:** Live adapters stay disabled until capability registry advances from `LOCAL_CAPTURE` -> `SANDBOX_VALIDATED` -> `PRODUCTION_CERTIFIED` with HFR/HPR provenance, Fidelius vectors, NRCeS v6.5.0 validation, and NHA/payer sign-off evidence.
- **Mermaid Verification:** `15/15` diagrams verified (`10` in `01_PRODUCT_RESEARCH.md`, `3` in `03_SYSTEM_ARCH.md`, `1` in `04_ROADMAP_TASKS.md`, `1` in `05_EXECUTIVE_PRD.md`).
- **Handoff State:** `NEXT_TURN: IMPLEMENTATION_READY` set in [`LOOP_STATE.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/LOOP_STATE.md).
