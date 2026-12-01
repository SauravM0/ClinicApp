# Sprint 2 QA & Clinical Audit (`qa/sprint-2-review.md`)

> **Auditor:** Antigravity | **Target:** Codex Sprint 2 Cycle 1 (`004`/`005`, `abdm.ts`, `whatsapp.ts`, `worker.ts`, `store.ts`) | **Date:** 2026-11-29T23:50:00+05:30

## 1. Observed Test & Build Verification (Sprint 2 Cycle 1)

| Check | Artifact | Observed Result | Notes |
|---|---|---|---|
| S1C3 Fixes | `s2c1-bugfix-green.txt` | **PASS (`38/38`, 3 files)** | `AMOUNT_MISMATCH` quarantine, single active UPI order, dual-secret fail-closed webhook, Tally receipt vouchers |
| Unit Tests | `s2c1-module-unit.txt` | **PASS (`20/20`, 5 files)** | Includes `abdm.ts` & `whatsapp.ts` |
| Integration Tests | `s2c1-module-integration.txt` | **PASS (`44/44`, 4 files)** | Real PG `clinic_test` — patient OTP, guardian VPC, ABHA verify, ABDM M2 consent, outbox `SKIP LOCKED` |
| Browser E2E | `s2c1-browser-green.txt` | **PASS (`2/2`)** | Desktop + mobile captures green |
| Licenses / Lint / Build | `s2c1-licenses.txt`, `lint`, `api-build`, `web-build` | **PASS (`EXIT_CODE=0`)** | 292 packages, 0 GPL/AGPL |

## 2. Bugs & Security/Clinical Gaps Found (Fix First in Sprint 2 Cycle 2)

| ID | Severity | Location | Finding & Impact | Required Fix |
|---|---|---|---|---|
| **S2C1-BUG-01** | **CRITICAL** | `src/apps/api/app.ts:149-158`, `store.ts:546,575-633` | (1) No rate-limiting on `POST /patient/auth/otp/request`; (2) `dev_otp` returns in HTTP JSON whenever `ALLOW_SANDBOX_ADAPTERS=true` (leaks live patient OTP in staging/sandbox-payment pilots!); (3) `patientProfiles()`/`verifyAbha()`/`buildAbdmBundle()` use DB owner (`adminTransaction`) instead of `clinic_app` RLS; (4) No `POST /patient/auth/logout` or dependent-switch context for verified guardians | Return `dev_otp` **ONLY** when `NODE_ENV==='test'`; add IP+phone rate-limit on OTP request/verify; add `POST /patient/auth/logout` & dependent-scoped portal read; enforce `clinic_app` RLS with patient session policy |
| **S2C1-BUG-02** | **HIGH** | `src/apps/api/whatsapp.ts:3-7,26-27`, `app.ts:122` | `TEMPLATES` defines only `opd_rx_*`; queued `appointment_reminder` throws `'Template language mismatch'` and dead-letters. Also `POST /patient-consents` Zod enum omits `'APPOINTMENT_REMINDER'` | Add `appointment_reminder_{en,hi,mr}` to `TEMPLATES` and `'APPOINTMENT_REMINDER'` to `POST /patient-consents` enum |
| **S2C1-BUG-03** | **HIGH** | `src/packages/contracts/abdm.ts:13-58` | `buildAbdmBundle()` attaches non-FHIR keys (`careContext`, `fidelius`, `validation`) to the FHIR `Bundle` root and omits `Patient`, `Practitioner`, `Organization`, `Encounter`, and `MedicationRequest` from signed `clinical_document_version` — fails HL7 `validator_cli.jar` | Separate `{ bundle, careContext, fidelius, validation }` envelope; include actual `Patient`, `Practitioner`, `Encounter`, `MedicationRequest` resources in `entry[]` |
| **S2C1-BUG-04** | **MEDIUM** | `001-foundation.sql:29`, `005-outbox-worker-rls.sql`, `store.ts:600` | `verifyAbha()` leaves `patient.abha_verified = false`; `005` drops `FORCE RLS` on `consent_event` too broadly | Migration `006` allows syncing `patient.abha_verified=true` (`UNIQUE(tenant_id,abha) WHERE abha_verified=true`); restore `FORCE RLS` on `consent_event` (worker reads via `set_config` per event tenant or dedicated `clinic_worker` role) |

## 3. Cycle 2 Re-Verification (`opencode/big-pickle`)

| Check | Result | Evidence |
|---|---|---|
| `S2C1-BUG-01..04` Fixes | **PASS (`52/52`, 5 files)** | `s2c2-qa-integration.txt` — OTP test-only + rate limit + logout, `appointment_reminder_*`, `{ bundle, careContext, fidelius, validation }` envelope, `FORCE RLS` restored on `consent_event` & `patient_session`, `patient.abha_verified` sync |
| Fidelius Vectors | **PASS (`23/23` unit)** | `fidelius-unit.txt` — short-Weierstrass Curve25519 + HKDF-SHA256 + AES-256-GCM matches `mgrmtech/fidelius-cli` vector byte-for-byte |
| `O-05` Schema & Contracts | **PASS (`82/82` total `npm test`)** | `s2c2-cycle2-test-all.txt` (13 files), `s2c2-cycle2-browser.txt` (`2/2`), `licenses` (292 pkgs, 0 GPL/AGPL), `lint`, `build` |

### New Cycle 2 QA Findings (Fix First in Sprint 2 Cycle 3)

| ID | Severity | Location | Finding & Clinical/Stock Impact | Required Fix |
|---|---|---|---|---|
| **S2C2-BUG-01** | **HIGH** | `src/db/007-lab-and-pharmacy.sql:338-364` | `return_quarantine_after_insert` sets `quarantined = true` on the **entire `pharmacy_batch`**, freezing all remaining good shelf stock during a customer return, and `REJECTED` returns leave the entire batch permanently `quarantined = true`! | Keep `pharmacy_batch.quarantined` for supplier/recall holds only; track returned qty separately (`return_quarantine` row) without freezing good shelf stock; `APPROVED` adds sealed qty back to `qty_on_hand` + `RETURN_APPROVED` ledger |
| **S2C2-BUG-02** | **HIGH** | `src/db/007-lab-and-pharmacy.sql:281,323` | (1) `dispense_line_before_insert()` reads `pharmacy_batch` without `FOR UPDATE`, risking concurrent dispense race; (2) Schedule H1 fallback `'UNVERIFIED'` allows H1 dispense without a valid prescriber `reg_no` | Lock batch row (`FOR UPDATE OF b`) in `dispense_line_before_insert()`; reject Schedule H1 dispense if prescribing doctor `reg_no` is null/empty |
| **S2C2-BUG-03** | **MEDIUM** | `src/packages/contracts/abdm.ts:32-49,93-104` | `OPConsultRecord`/`PrescriptionRecord` `Composition` lacks `section[]` links to `Encounter`/`MedicationRequest`, and `MedicationRequest` uses `assessment` text instead of actual `clinical_document_version.content.medications[]` | Populate `Composition.section[]` + real signed `medications[]` (`dosageInstruction` text + route) when present |

## 4. Cycle 3 Verification & Sprint 2 Closeout (`opencode/big-pickle`)

| Check | Artifact | Observed Result | Notes |
|---|---|---|---|
| `npm test` (unit+int) | `s2c3-unit.txt` | **PASS (`92/92`, 16 files, `EXIT_CODE=0`)** | Includes `S2C2-BUG-01..03`, `fidelius`, `dek`, `o05` |
| `npm run test:integration` | `s2c3-integration.txt` | **PASS (`63/63`, 7 files)** | Real PG `clinic_test`; `o05-api-dek` 5/5 PASS (`EXIT_CODE=0`) |
| `npm run test:browser` | `s2c3-browser.txt` | **PASS (`3/3`, `EXIT_CODE=0`)** | Full lab -> doctor verify/ack -> FEFO dispense + desktop/390px mobile |
| `licenses`, `lint`, `build` | `s2c3-licenses/lint/build-*.txt` | **PASS (`EXIT_CODE=0`)** | 292 packages, 0 GPL/AGPL; Next.js 16 + NestJS `tsc` clean |

### Cycle 3 QA Findings (Fix First in Sprint 3 Cycle 1)

| ID | Severity | Location | Finding & Clinical/Security Impact | Required Fix |
|---|---|---|---|---|
| **S2C3-BUG-01** | **CRITICAL** | `003-opd-billing-and-gst.sql:93`, `store.ts:703-718` | `invoice_visit_once` restricts 1 non-voided invoice/visit. If consultation invoice is already `FINALIZED`/`PAID`, pharmacy dispense throws **`409 Conflict`**, blocking dispensing after front-desk payment! | Migration `010`: replace `invoice_visit_once` with per-bill-type (`CONSULT`/`LAB`/`PHARMACY`) or allow multiple invoices per visit; restrict pharmacist to `PHARMACY` invoices |
| **S2C3-BUG-02** | **CRITICAL** | `009-tenant-dek.sql:7,21`, `dek.ts:14-45,73`, `store.ts:147-151`, `init-env.mjs:9` | (1) `tenant_key.fidelius_private_key` is stored **plaintext** (`SELECT` granted to `clinic_app`); (2) `dek.ts` AAD binds only `tenantId` and lacks `key_version`/`TENANT_KEK_PREVIOUS` rotation (rotating DEK/KEK breaks old PHI); (3) `openPhi()` returns unsealed objects silently; (4) `init-env.mjs` omits `TENANT_KEK_MASTER` | Encrypt `fidelius_private_key` with DEK; embed `key_version` + full AAD `(tenant_id, table, row_id, field, key_version)`; support `TENANT_KEK_PREVIOUS` unwrap; fail closed on unsealed expected PHI; seed `TENANT_KEK_MASTER` in `init-env.mjs` |
| **S2C3-BUG-03** | **HIGH** | `008-s2c2-pharmacy-fixes.sql:86`, `app.ts:151-157` | `return_quarantine_before_update()` lacks `OLD.status='QUARANTINED'` check (`REJECTED -> APPROVED` could credit stock); no HTTP API/UI or E2E test exists for `return_quarantine` inspect or `schedule_h1_register` query | Enforce `OLD.status='QUARANTINED'` in trigger; add `POST /pharmacy/returns`, `POST /pharmacy/returns/:id/inspect`, `GET /pharmacy/schedule-h1` + API/E2E tests |
| **S2C3-BUG-04** | **MEDIUM** | `abdm.ts:49,128`, `LOOP_STATE.md` | `abdm.ts` invents a `MedicationRequest` from `assessment` when `medications` is empty and emits `dosageInstruction:[{text:""}]` when fields omit text; Codex did not flip `LOOP_STATE.md` to `ANTIGRAVITY` after Cycle 3 | Omit synthetic `MedicationRequest` if `medications` empty; omit empty `dosageInstruction`; always update `LOOP_STATE.md` at cycle end |
