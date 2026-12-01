# 05 Executive PRD — Master Product & Technical Specification Index

> **Status:** `IMPLEMENTATION_READY` (Product Research, Feature Matrix, System Architecture & 12-Sprint Roadmap Reconciled)  
> **Note on Evidence:** Specifications below define target architecture, workflows, and release gates. Live ABDM/NHCX adapters remain capability-gated (`LOCAL_CAPTURE` -> `SANDBOX_VALIDATED` -> `PRODUCTION_CERTIFIED`) until NHA/payer certification evidence is recorded.

---

## 1. Master Specification Index

| Document | Role & Audience | Key Contents |
|---|---|---|
| [`docs/00_SYNC_BOARD.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/00_SYNC_BOARD.md) | Joint Sign-Off & Audit Ledger | 10-module checklist, Codex architecture checklist, Cross-Audit resolution table & Antigravity sign-off |
| [`docs/01_PRODUCT_RESEARCH.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/01_PRODUCT_RESEARCH.md) | Product, Clinical & Regulatory Spec | End-to-end workflows for Modules 1–10, 10 Mermaid diagrams, Indian regulatory rules, and edge-case audits |
| [`docs/02_FEATURE_MATRIX.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/02_FEATURE_MATRIX.md) | Commercial Tiering, RBAC & SLAs | Tier 1 / Tier 2 / Tier 3 feature flags, role permissions, API routes, and objective acceptance criteria |
| [`docs/03_SYSTEM_ARCH.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/03_SYSTEM_ARCH.md) | Backend, Schema, Security & Ops Spec | Tech stack, PostgreSQL `FORCE RLS` ERD, `/api/v1` REST/outbox contracts, Fidelius/FHIR R4 & failure invariants |
| [`docs/04_ROADMAP_TASKS.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/04_ROADMAP_TASKS.md) | Engineering Execution Plan | 12-sprint delivery sequence, CI/CD & release gates, observability, and acceptance traceability |

```mermaid
flowchart LR
  PR["01_PRODUCT_RESEARCH.md: Workflows + Edge Cases"] --> FM["02_FEATURE_MATRIX.md: Tiers + RBAC + SLAs"]
  FM --> SA["03_SYSTEM_ARCH.md: NestJS + Postgres RLS + FHIR"]
  SA --> RM["04_ROADMAP_TASKS.md: Sprints 1-12 + Release Gates"]
  RM --> PRD["05_EXECUTIVE_PRD.md: Unified Build Blueprint"]
```

---

## 2. Product Positioning & Exact Tier 1 MVP Scope

- **Target Market & Progressive Architecture:** Single modular multi-tenant codebase scaling via organization feature flags from **Tier 1 (Solo Clinic, 1–2 doctors)** -> **Tier 2 (Polyclinic + In-House Lab/Pharmacy, 1–3 branches)** -> **Tier 3 (20–150+ Bed Multi-Branch Hospital + IPD/NHCX/AI/IoT)** without destructive schema migrations.
- **Commercial Differentiators:** Zero per-booking marketplace fees (unlike Practo Ray), clinic-owned WABA/patient data, real-time SSE multi-station routing, India-native GST + TallyPrime XML + NHCX FHIR R4 billing, and compliance-by-architecture (DPDP + ABDM).

### Tier 1 MVP (Sprints 1–4) vs. Deferred Scope

| Domain | Included in Tier 1 MVP (Sprints 1–4) | Explicitly Deferred (Tier 2: S5–S8 / Tier 3: S9–S12) |
|---|---|---|
| **Identity & Queue** | Tenant/branch RBAC, UHID (`SPD-YY-SEQ`) + `TMP` alias + human duplicate review, slot/walk-in booking, 3-step queue | Multi-station SSE routing, allowlisted Lobby TV `/display/queue`, enrolled Windows SQLite offline drafts (**S5**) |
| **Doctor OPD** | Vitals (`<18y` parent height w/ decline codes), SOAP templates, ICD-10/SNOMED, e-Rx + Schedule X teleconsult guard, immutable `clinical_document_version` + addenda, Noto Devanagari PDF | Offline clinical drafts (`409` dual-draft merge, **S5**), AI Voice-to-SOAP/summaries (**S12**), IoT/CGM streams (**S12**) |
| **Billing & GST** | Integer paise ledger, effective-dated `tax_rule` (0/5/12/18%), sequential `INV`/`CN` per `(branch, FY)`, cash/UPI sandbox + webhook `inbox_event`, shift close | Package `package_component_allocation` + Tally daily `outbox_event` (**S7**); IPD `>₹5k` bed GST, NHCX/TPA claims & reversals (**S9–S10**) |
| **Lab & Pharmacy** | Clinical order/external notes & PCPNDT Form F retention flag | In-house LIS (90m TAT, barcode, ASTM/HL7v2 dedupe, `critical_ack`), FEFO pharmacy, H1 register, `return_inspection` (**S6**) |
| **Patient & Compliance** | Neutral notification + signed Rx PDF link, DPDP `consent_event` baseline, hash-chained `audit_event`, ABDM M1 **`LOCAL_CAPTURE` only** | `/api/v1/patient/*` OTP portal, `guardian_link` VPC, reminders, WABA/DLT outbox (**S5**); ABDM M2 (**S7**); M3 HIU & group BI (**S10–S11**) |

---

## 3. Canonical Technology Stack & Security Invariants

| Layer | Approved Stack (`docs/03_SYSTEM_ARCH.md`) | Non-Negotiable Boundary |
|---|---|---|
| **Frontend Web** | Next.js TypeScript PWA (`360px–1440px`) | App-shell caching only; **zero persistent clinical PHI** in browser `localStorage`/IndexedDB |
| **Backend API** | NestJS Modular Monolith (`/api/v1`, OpenAPI 3.1 REST) | Authoritative server RBAC + `Idempotency-Key` (>=7d) + `If-Match` optimistic locking; GraphQL deferred |
| **Database** | PostgreSQL (`timestamptz` UTC, integer paise, UUIDs) | `FORCE ROW LEVEL SECURITY` (`app.tenant_id`, `app.branch_id`), composite tenant FKs, `ON DELETE RESTRICT` |
| **Queue & Cache** | Valkey 8 (BSD-3) + PostgreSQL `outbox_event` / `inbox_event` | PG outbox with `SKIP LOCKED` is durable truth; Valkey used strictly for disposable cache/rate-limits/signals |
| **Offline Edge** | Clinic-managed Windows bridge + **encrypted SQLite WAL** | OS credential store key, outbound TLS, **8h lease / 24h max draft age**, `409` dual-draft retention (zero CRDT/LWW) |
| **PDF & FHIR** | Network-off Chromium/Playwright + Noto Sans/Devanagari (OFL); `@medplum/core` + `@medplum/fhirtypes` | Apache-2.0 / MIT / BSD allowlist pinned in `src/` lockfiles; **zero GPL/AGPL code reuse** |
| **Encryption & Storage** | Private object store (`<=300s` signed URLs); KMS/HSM KEK wrapping per-tenant DEK | `AES-256-GCM` with AAD `(tenant_id, table, row_id, field, key_version)` + HMAC-SHA256 blind indexes; `TLS 1.2+` |

---

## 4. Resolved Cross-Audit & Architectural Decisions

1. **Offline Queue Lease, Missed-Token & Offline-Signature Policy:**
   - Offline check-ins on enrolled Windows bridges issue `TMP-<device-id>-<counter>` drafts committing `{device_id, lease_id, event_id, idempotency_key}` before server atomic allocation of canonical UHID and `queue_token`; aliases remain audited.
   - Recall/missed-token rules: `2` recalls spaced `3m` -> `SKIPPED`; max `2` reinstatements per session (`+2` slots behind active head); `+30m` post-session cutoff -> `NO_SHOW` (offline `TMP` tokens synced post-cutoff route to `RESCHEDULE_NEEDED`). Lobby TV allows **only `token_number`, `station`, `coarse_state`** (zero initials/PHI).
   - **Offline final signatures are strictly prohibited:** offline clinical notes stay `DRAFT` -> reconnect stages `PENDING_SIGN_CONFIRMATION` requiring server re-authorization of `nmc_reg_no`, branch membership, and active `lease_id`, fresh CDS re-check, and manual Doctor sign click (`409` retains both drafts on version conflict).
2. **Package Component Allocation & Claim Reversal / Clawback Policy:**
   - Health/surgical packages store `package_component_allocation` metadata expanded into immutable `invoice_line` snapshots at finalization so `>₹5,000/day` non-ICU `bed_stay` days and retail consumables carry exact GST taxability.
   - `invoice` tracks `patient_balance_paise` and `claim_balance_paise` independently (`payment_allocation <= invoice_due`). Post-settlement TPA clawbacks append a `tpa_claim` adjudication event without mutating finalized invoices — shifting unpaid delta back to `patient_balance_paise` or issuing an admin-approved `credit_note`/`refund` + Sec 194J TDS adjustment voucher.
3. **ABDM / NHCX Certification & Adapter Capability Registry:**
   - Every facility/adapter/profile reports `LOCAL_CAPTURE`, `SANDBOX_VALIDATED`, or `PRODUCTION_CERTIFIED`. Live ABDM/NHCX adapters stay disabled unless HFR/HPR verification provenance (`source`, `retrieved_at`, `status`), Fidelius vector tests (Curve25519 + HKDF-SHA256 + AES-256-GCM), NRCeS v6.5.0 profile validation (rejecting/quarantining invalid bundles), and NHA/payer acceptance evidence are present.

---

## 5. Master Indian Compliance & Security Checklist

| Regulatory Domain | Mandatory Controls & Enforced Limits |
|---|---|
| **ABDM (M1–M3) & HFR/HPR** | Separate `abha_verified_at` tracking; M2 Fidelius zero-plaintext HIP push; M3 consent signature/expiry/actor validation + external provenance (never silent chart merge) |
| **NHCX (Cashless Claims)** | NRCeS FHIR R4 `Coverage`/`Claim`/`ClaimResponse`/`Communication`/`PaymentNotice`; legacy PDF packet adapter clearly separated and never labeled as NHCX |
| **DPDP Act 2023 & Rules 2025** | Phased configurable controls (`Rules 1,2,17–21` at pub; `Rule 4` at 1y; `Rules 3,5–16,22–23` at 18m); multilingual `consent_event`, `guardian_link` VPC (`<18y`, read/send-time check), WORM `audit_event >= 1y`, DPBI 72h / CERT-In 6h breach export |
| **Statutory Retention Locks** | Record-class/state `retention_policy` (`3–5y` OPD/IPD NMC/CEA, `2y / litigation` PCPNDT Form F, `10y / court disposal` MLC); legal hold blocks premature clinical erasure |
| **Indian GST & Income Tax** | Effective-dated `tax_rule`: OPD/Labs/ICU/Non-ICU `<=₹5k`/IPD composite `0%`; Non-ICU `>₹5k/day` `5%` (no ITC); OPD pharma `0/5/12/18%`; Sec 194J `10%` TDS excl. GST; Sec 269ST `>=₹2L` cash guard |
| **Clinical & Pharmacy Safety** | Verified NMC Reg No. sign gate; Schedule X/NDPS blocked on `TELECONSULT`; FEFO row-level batch locks + expired batch `422` block; Schedule H1/X register; `return_inspection` quarantine |

---

## 6. 12-Sprint Delivery Order & Release Gates

> **Active Workspace Note:** Per [`docs/04_ROADMAP_TASKS.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/04_ROADMAP_TASKS.md), active cycle work (`S3C1-BUG-01..05` + `O-07`) closes before advancing greenfield sprint gates; roadmap deliverables remain unverified until CI/test evidence is recorded.

| Tier | Sprint | Core Deliverable | Mandatory Exit Gate Evidence |
|---|---|---|---|
| **Tier 1** | **Sprint 1** | Platform foundation (NestJS/Next, PG RLS, `audit_event`, `outbox_event`, DEK, CI) | Real-PG migration/rollback, negative cross-tenant RLS tests, GPL/AGPL + secret scan pass |
| **Tier 1** | **Sprint 2** | Solo OPD vertical slice (UHID/`TMP`, queue, vitals, e-Rx sign + addenda) | E2E OPD flow, unauthorized signer `403`, idempotency replay, zero plaintext PHI logs |
| **Tier 1** | **Sprint 3** | Billing foundation (`tax_rule`, `INV`/`CN`, split tender, webhook `inbox_event`, PDF) | Integer paise property tests, GST/credit fixtures, concurrency sequence test |
| **Tier 1** | **Sprint 4** | **Tier 1 Solo Clinic GA** (3-step queue, OPD, billing, neutral notify, M1 `LOCAL_CAPTURE`) | Synthetic UAT (`360–1440px`, low-BW), DB restore drill, pilot ops & incident runbooks |
| **Tier 2** | **Sprint 5** | Multi-station SSE, allowlisted Lobby TV, OTP portal, `guardian_link`, Windows SQLite edge | SSE allowlist assertion, `8h` lease/`24h` revocation, `409` dual-draft test, send-time consent |
| **Tier 2** | **Sprint 6** | In-house Lab (TAT, ASTM/HL7v2 dedupe, `critical_ack`) & FEFO Pharmacy (`return_inspection`) | Batch concurrency (`0` negative), analyzer hash quarantine, panic read-back, expiry block |
| **Tier 2** | **Sprint 7** | ABDM M2 (Fidelius, NRCeS validator, callbacks), HFR/HPR provenance, Tally daily `outbox_event` | Official Fidelius vectors, pinned NRCeS IG pass, zero outbound plaintext, balanced Tally XML |
| **Tier 2** | **Sprint 8** | **Tier 2 Polyclinic GA** (Feature flags, LIS/RIS ops, reminders, aggregates, security review) | Load/SSE reconnect, worker backlog, KMS rotation & DPDP withdrawal tabletop, rollback drill |
| **Tier 3** | **Sprint 9** | IPD & Wards (`bed_stay`, atomic transfers, MAR, ward indents, decoupled discharge, IPD GST) | Concurrent bed test, midnight/same-day IST dedupe, `>₹5k` GST fixtures, open-indent gate |
| **Tier 3** | **Sprint 10** | NHCX FHIR claims, legacy TPA packets, claim reversals, granular Tally/194J, multi-branch stock | NHA sandbox/payer evidence, claim retry/correlation, branch RLS tests, legal tax/TDS review |
| **Tier 3** | **Sprint 11** | Hospital ops & group BI (read replica RLS, OT/implants, `DischargeSummary`, `retention_policy`, break-glass) | BI RLS isolation & latency, WORM audit tamper test, retention hold/erase simulation |
| **Tier 3** | **Sprint 12** | **Tier 3 Enterprise GA** (HA, SIEM, migration tooling, separately gated AI cited drafts & reviewed IoT) | Pen-test closure, SLO/DR sign-off, 100% AI citation/zero-auto-write + device review gates |
