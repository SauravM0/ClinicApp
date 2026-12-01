# Sprint 1 QA & Clinical Audit (`qa/sprint-1-review.md`)

> **Auditor:** Antigravity | **Target:** Codex Cycle 1 Build (`src/` & `tests/`) | **Date:** 2026-11-29T21:05:00+05:30

## 1. Observed Test & Build Verification

| Check | Artifact / Output | Observed Result | Notes |
|---|---|---|---|
| Unit Tests | [unit-green.txt](file:///C:/Users/Alexa/Desktop/Clinic%20APP/tests/results/unit-green.txt) | **PASS (`6/6`)** | Zod schema, unknown DOB/ABHA preservation, FHIR `Patient` mapping |
| Integration Tests | [integration-green.txt](file:///C:/Users/Alexa/Desktop/Clinic%20APP/tests/results/integration-green.txt) | **PASS (`13/13`)** | Real PostgreSQL RLS, `NOBYPASSRLS`, forged tenant/header rejection, concurrent slot exclusion, idempotency replay/409, DOB TZ, audit `42501`, role revocation |
| Lint & Builds | [lint.txt](file:///C:/Users/Alexa/Desktop/Clinic%20APP/tests/results/lint.txt), [api-build.txt](file:///C:/Users/Alexa/Desktop/Clinic%20APP/tests/results/api-build.txt), [web-build.txt](file:///C:/Users/Alexa/Desktop/Clinic%20APP/tests/results/web-build.txt) | **PASS (`EXIT_CODE: 0`)** | ESLint, NestJS `tsc`, Next.js 16 Turbopack build |
| Browser E2E | [browser-red.txt](file:///C:/Users/Alexa/Desktop/Clinic%20APP/tests/results/browser-red.txt) + `error-context.md` | **FAIL (`1/1` failed)** | **S1-BUG-01:** UI created duplicate patients on retry after dropped response |
| License Gate | `src/LICENSE`, `src/scripts/check-licenses.mjs` | **MISSING** | Files do not exist yet (`npm run licenses` unverified) |

## 2. Bugs & Clinical Workflow Gaps Found

| ID | Severity | Location | Finding & Clinical/Security Impact | Required Fix (Cycle 2) |
|---|---|---|---|---|
| **S1-BUG-01** | **CRITICAL** | `src/apps/web/app/page.tsx:42,48` | `register()` & `book()` call `crypto.randomUUID()` **inside** submit handler. When network drops the response (`clinic.spec.ts`), retry sends a **new** `Idempotency-Key` — `error-context.md` lines 102–103 show **2 patients** (`ALPHA-26-0000001` & `ALPHA-26-0000002`) created for the same person | Persist a `pendingIdempotencyKey` per form payload in React state/ref; reuse same key on retry; clear only on `200/201` or form input change. Re-run `test:browser` until GREEN |
| **S1-BUG-02** | **HIGH** | `src/LICENSE`, `src/scripts/check-licenses.mjs`, `HANDOFF_CODEX_TO_AGY.md` | Missing `Apache-2.0` `LICENSE` file and `check-licenses.mjs` script referenced in `package.json`; Codex Cycle 1 build results not yet appended to `HANDOFF_CODEX_TO_AGY.md` | Add `src/LICENSE` (`Apache-2.0`), implement `check-licenses.mjs` blocking `GPL*`/`AGPL*`, record output in `tests/results/`, and log in `HANDOFF_CODEX_TO_AGY.md` |
| **S1-BUG-03** | **HIGH** | `src/db/001-foundation.sql:25-31`, `src/packages/contracts/registration.ts` | Missing `gender` (`male\|female\|other\|unknown`) which is **mandatory `1..1`** in NRCeS ABDM FHIR `Patient` v6.5.0; missing `dob_precision` (`EXACT\|MONTH_YEAR\|ESTIMATED_YEAR`) for Indian walk-ins stating approximate age | Add `002` migration adding `gender` (default `'unknown'` on legacy rows, required on new/UI) and `dob_precision`; map `Patient.gender` in `toFhirPatient()` |
| **S1-BUG-04** | **HIGH** | `src/apps/api/store.ts:62`, `001-foundation.sql:32-44` | `GET /patients` returns `LIMIT 100` with no `?q=` search (phone/UHID/name) or non-blocking duplicate hint (`name + phone`), causing duplicates once clinic exceeds 100 patients. `appointment` only allows `BOOKED\|CANCELLED` with strict slot exclusion — no walk-in **Visit / Queue Token** progression (`CHECKED_IN -> WAITING_DOCTOR -> IN_CONSULT -> COMPLETED`) | Add `GET /patients?q=...` + non-blocking duplicate hint; add `visit` + daily branch `token_no` state machine decoupled from exclusive `appointment` slot constraint |
| **S1-BUG-05** | **MEDIUM** | `src/apps/api/store.ts:75`, `src/apps/web/app/page.tsx:19` | `Store.mutate()` hardcodes `['reception','admin']`, blocking `doctor` consultation/e-Rx mutations; `page.tsx` calls `response.json()` without content-type guard (breaks on HTML/502 errors) | Replace hardcoded role check with explicit operation-to-role permission map; guard `response.json()` safely in web client |
| **S1-BUG-06** | **LOW** | `src/apps/api/store.ts:62,69` | `SELECT * FROM patient` exposes `abha`/`phone` unnecessarily in general queue lists; `attempts` rate limiter in `app.ts` is process-local only | Project minimal patient fields in list views; keep rate-limit caveat documented for multi-worker prod |

## 3. Cycle 2 Re-Verification (OpenCode `deepseek-v4.1-flash-free`)

| Check | Result | Evidence |
|---|---|---|
| `npm run licenses` | **PASS (`EXIT_CODE: 0`)** | `licenses.txt` — 267 packages, 0 GPL/AGPL (`src/LICENSE` + `check-licenses.mjs` added) |
| `npm run test:unit` | **PASS (`8/8`, `EXIT_CODE: 0`)** | `unit-green.txt` — added gender & `dob_precision` validation |
| `npm run test:integration` | **PASS (`23/23`, 2 files, `EXIT_CODE: 0`)** | `integration-green.txt` — `OPD-07/08/09/10/12(API)/13/14/16` verified on real PG |
| `npm run test:browser` | **PASS (`1/1`, `EXIT_CODE: 0`)** | `browser-green.txt` — `S1-BUG-01` fixed via `useRef` `Idempotency-Key` map |
| `lint`, `build:api`, `build:web` | **PASS (`EXIT_CODE: 0`)** | Verified in `tests/results/` |

### New Cycle 2 QA Findings (Fix in Cycle 3)

| ID | Severity | Location | Finding & Clinical/Security Impact | Required Fix |
|---|---|---|---|---|
| **S1C2-BUG-01** | **HIGH** | `src/apps/api/store.ts:248`, `pdf.ts:74` | `GET /clinical-documents/:id/versions/:version/download` allows `reception` to download **unsigned `DRAFT`** versions without restriction or prominent watermark | Restrict `reception`/non-author download to **`signed = true`** (`409` on unsigned draft); if `doctor` previews draft, render bold `"DRAFT — NOT VALID FOR DISPENSING"` watermark |
| **S1C2-BUG-02** | **HIGH** | `002-opd-queue-and-emr.sql:24`, `store.ts` | `visit.appointment_id` lacks FK `(tenant_id, appointment_id)` & uniqueness (`1 visit per booked appointment`), and no API endpoint exists for **Doctor Reassignment** (`OPD-08` test used raw SQL `UPDATE`) | Add FK + `UNIQUE(tenant_id, appointment_id) WHERE appointment_id IS NOT NULL` + `POST /visits/:id/reassign` (`reception`/`admin`, increments `visit.version`) |
| **S1C2-BUG-03** | **MEDIUM** | `src/apps/api/store.ts:128` | `duplicate_hint` passes unescaped `%${input.name}%` to `ILIKE` (1-char name matches everything) | Escape `%`/`_` wildcards and require `length(trim(name)) >= 3` for fuzzy name match |
| **S1C2-BUG-04** | **MEDIUM** | `src/compose.yaml:17`, `tests/browser/clinic.spec.ts` | `compose.yaml` still uses `redis:7.2-alpine` (`O-03` recommends `valkey/valkey:8-alpine`); Playwright E2E covers Cycle 1 only, not `Today's queue` / `Consultation` / PDF UI | Switch `compose.yaml` to `valkey/valkey:8-alpine` and extend Playwright E2E to cover check-in → consult → sign → PDF/billing |

## 4. Cycle 3 Verification & Sprint 1 Closeout (`2026-11-29T23:31`)

| Check | Result | Evidence |
|---|---|---|
| `node scripts/setup.mjs --test` | **PASS (`EXIT_CODE=0`)** | `setup-test.txt` — `003-opd-billing-and-gst.sql` applied cleanly |
| `npm run licenses` | **PASS (`EXIT_CODE=0`)** | `licenses.txt` — 292 packages (`qrcode@1.5.4` MIT), 0 GPL/AGPL; `valkey/valkey:8-alpine` in `compose.yaml` |
| `npm run test:unit` | **PASS (`18/18`, 4 files)** | `unit-green.txt` |
| `npm run test:integration` | **PASS (`33/33`, 3 files)** | `integration-green.txt` — `S1C2-BUG-01..04` resolved; `OPD-01..16` OPD/Billing/UPI/Tally core verified |
| `npm run test:browser` | **PASS (`2/2`)** | `browser-green.txt` — full E2E check-in → consult → signed PDF → invoice → UPI QR → Tally XML |
| `lint`, `build:api`, `build:web` | **PASS (`EXIT_CODE=0`)** | `lint.txt`, `api-build.txt`, `web-build.txt` |

### Cycle 3 Financial & Security QA Findings (Fix First in Sprint 2 Cycle 1)

| ID | Severity | Location | Finding & Financial/Security Impact | Required Fix |
|---|---|---|---|---|
| **S1C3-BUG-01** | **CRITICAL** | `src/apps/api/store.ts:407-420,453-462` | (1) `paymentWebhook` `CAPTURED` never checks `event.amount_paise === payment.amount_paise` (tampered/partial capture marks full invoice paid); (2) `createOrder()` permits multiple open `PENDING` UPI orders per invoice; (3) `payment_allocation` inserts full `payment.amount_paise` even if `paid_paise` was capped by `Math.min(...)` | Reject/quarantine `CAPTURED` if `event.amount_paise !== payment.amount_paise` (`AMOUNT_MISMATCH`); allow max 1 active `PENDING` order per invoice; block allocation overflow (`paid_paise + amount <= total_paise`) |
| **S1C3-BUG-02** | **HIGH** | `src/apps/api/store.ts:424` | `WEBHOOK_FALLBACK_SECRET` (`'local-sandbox-webhook-secret'`) is used whenever `PAYMENT_WEBHOOK_SECRET` env is unset — unsafe in production | Fail closed unless `NODE_ENV === 'test'` or explicit `ALLOW_SANDBOX_ADAPTERS=true` |
| **S1C3-BUG-03** | **HIGH** | `src/apps/api/store.ts:478-483`, `tally.ts:37` | `tallyExport()` filters `invoice_line` by `finalized_at` without excluding `VOIDED`/`DRAFT`, while `payments` filters by `captured_at`; Day-2 UPI capture for Day-1 invoice returns empty `<ENVELOPE>` (`sales=0`) | Filter `i.status NOT IN ('DRAFT','VOIDED')`; emit separate Receipt Vouchers for prior-day captures or document same-day scope explicitly |
| **S1C3-BUG-04** | **MEDIUM** | `003-opd-billing-and-gst.sql:152-178` | `credit_note` & `refund` tables exist but refund/credit-note API endpoints + `clinic_admin` approval & `IGST` split remain unbuilt | Implement in Sprint 2 billing hardening |
