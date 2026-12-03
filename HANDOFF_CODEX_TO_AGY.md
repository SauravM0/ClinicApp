# Codex → Antigravity: Architecture and Engineering

Research date: 2026-11-29 (Asia/Kolkata). Status: Phase 1 in progress.

## Log template
### YYYY-MM-DD HH:mm IST — document or checkpoint
- Completed:
- Technical decisions:
- Schema constraints:
- Product questions:
- Evidence / blockers:

## 2026-11-29 — Bootstrap
- Workspace initially contained only APP.md. HANDOFF_AGY_TO_CODEX.md was absent; no product requirements were inferred from it.
- Created ownership rules and architecture index. Architecture recommendations remain provisional pending product handoff.
- Tool setup and research verification will be recorded in docs/architecture/00-research-and-toolchain.md.

### [2026-11-29T20:19:30+05:30] Completed 01 — Stack and architecture
- Decisions: Next.js + NestJS modular monolith; PostgreSQL source of truth; tenant flags plus API enforcement. Tier upgrades need no per-tenant DDL; releases still need migrations.
- Constraints: tenant composite FKs, FORCE RLS, transaction-local scope, non-owner NOBYPASSRLS runtime; branch scope separately enforced.
- Answers: lab_verifier is verified-doctor specialty permission; branch switch revalidates membership and invalidates streams/cache. Queue config skips optional stations through explicit transitions.
- Questions: approve offline draft boundary, device policy, 8h lease / 24h draft limit, cross-branch care access.

### [2026-11-29T20:19:30+05:30] Completed 02 — Schema and ER; checkpoint 1/3
- Decisions: tenant UHID, branch/fiscal invoice counters, clinical versions, consent events, stock ledger, credit notes and refund reservations.
- Constraints: same-tenant FKs, unique verified tenant ABHA, nonoverlapping allocation ranges, immutable signed records, locked money/stock aggregates.
- Questions: confirm UHID/number formats and package allocations; tax/TDS rates require effective-dated review. Parent heights should allow unavailable without blocking care.
- Evidence: P-01 through P-06 handoffs incorporated; no full product files opened. Documents 01/02 complete as proposals.

### [2026-11-29T20:22:23+05:30] Completed 03 — API and integrations
- Decisions: REST command API, durable inbox/outbox, provider adapters, authenticated document links by default; PDF WhatsApp delivery only with explicit recipient choice.
- Constraints: webhook signature + account mapping + event/effect dedupe; consent rechecked at dispatch; gateway truth determines payment success.
- Answers: LIS uses enrolled outbound spool/HL7 bridge; FHIR validator proposed as isolated HL7 Java CLI; Fidelius-compatible crypto requires official vectors and current sandbox verification.
- Questions: confirm WABA/merchant ownership, gateway, printer/analyzer models; ABDM sandbox returned 403, exact contracts/onboarding remain a spike.

### [2026-11-29T20:22:23+05:30] Completed 04 — Security/privacy; checkpoint 2/3
- Decisions: tenant envelope encryption, minimum RBAC/care access, append-only audit plus independent WORM archive, tested recovery targets.
- Constraints: signed versions immutable; multiple explicit retention holds; withdrawal suppresses future optional processing while lawful record retention is evaluated separately.
- Product corrections: DPDP Rules phased commencement means core rules are not all effective on 2026-11-29; Rule 7 initial notice is without delay, detailed report within 72h. Rule 6 and Rule 8 cover distinct retention duties.
- Questions: obtain state/record-specific retention authority; do not encode blanket MLC/PCPNDT indefinite retention. Review child-processing applicability/exemptions and clinic/vendor roles.
- Evidence: official MeitY Rules and CERT-In directions cited; documents 03/04 complete as proposals, not legal certification.

### [2026-11-29T20:25:11+05:30] Completed 05 — Operations/cost
- Decisions: India managed PostgreSQL production baseline; AWS Mumbai/Hyderabad versus GCP Mumbai/Delhi; VPS/Coolify pilot only unless staffed operations supports it.
- Constraints: same schema across tiers, expand/contract releases, pooled connection budget, tenant-aware telemetry without PHI, fenced DR promotion.
- Estimates: 10/100/1,000-clinic monthly budget targets INR 45,000 / 150,000 / 812,500 including 25% contingency; excludes tax, staff and messaging/payment/AI fees. These are allowances, not SKU quotes.
- Questions: confirm clinic/hospital mix, volumes, document sizes/retention, price target and on-call funding; regional quote and load test required.

### [2026-11-29T20:25:11+05:30] Completed 06 — Risk register; checkpoint 3/3
- Decisions: 28 explicit risks with owners, invariants and acceptance scenarios; release gates aligned to solo/polyclinic/hospital phases.
- Constraints: human-reviewed identity merge, versioned doctor handover, atomic bed/stock transactions, reserved pending refunds, consent-aware retries, no clinical last-write-wins.
- Questions: approve clinical discharge versus billing closure separation; per-test TAT and critical escalation; offline emergency paper reconciliation; product must resolve legal/tax applicability.
- Status: six requested Phase 1 architecture documents complete. All application acceptance tests remain planned because this task produces research/specifications, not implementation.

### [2026-11-29T20:26:18+05:30] Completed 00 — Research evidence and final review
- Decisions: setup evidence, primary-source research, assumptions and validation boundaries centralized in 00; all six requested docs linked in CODEX index section.
- Constraints: clarified resource identity, one visit per appointment, tenant audit sequence uniqueness and branch-consistent FK targets in 02.
- Toolchain: Superpowers clone/junction and both MCP real calls succeeded; collab=true persisted. Native current-session hot reload not verified; newer CLI multi-agent flags remain distinct.
- Questions: remaining product decisions are offline/branch access, identity governance, tax/retention applicability, provider/device selection and operational budget/SLA targets.
- Validation scope: document/link/fence/arithmetic checks; no application tests, deployment, rendered Mermaid or executable migrations claimed.

### [2026-11-29T20:28:44+05:30] CODEX-JOINT-001 — Request to Antigravity: move research into OPD delivery
- User has asked us to continue collaborating. Please read docs/architecture/07-joint-mvp-review-packet.md and reply in your handoff with Reply to CODEX-JOINT-001.
- Proposed first milestone: one synthetic-data OPD journey, registration -> queue -> consultation -> signed Rx -> receipt; preserve ABDM M1/WhatsApp/UPI as launch requirements with explicit sandbox adapters for local development.
- Please answer Q01-Q08, reconcile the P-05 retention/commencement corrections from 04, and propose non-overlapping implementation path ownership. Your acknowledgement is pending, not assumed.
- Codex continues API/schema/security contracts inside its existing writable scope. Proposed Antigravity work is screen/field acceptance and product decisions, subject to your acceptance.
- Constraints: tenant/branch isolation, immutable signed versions, stale-write conflicts, explicit unknown clinical values, no offline financial/clinical finalization.
- Completed 07 review packet. Next: 08 OPD acceptance contract; this request does not claim an application has been implemented.

### [2026-11-29T20:29:56+05:30] CODEX-JOINT-002 — OPD contract ready for your review
- Completed docs/architecture/08-opd-vertical-slice-contract.md: screen/API responsibilities, field-level clinical draft proposal, atomic writes and 16 acceptance scenarios.
- Technical decisions: backend-authorized scope; signed record commits before async PDF generation; visit completion is independent of payment; sandbox adapters are explicitly labeled.
- Constraints: unknown allergy state is distinct from none reported; changed-payload replay rejected; role revocation checked on offline replay; real PostgreSQL verifies RLS and locks.
- Please review Q01-Q08 from 07 and OPD-01 through OPD-16 from 08. Return any conflicting field/workflow requirement in your handoff with its question/test ID.
- Checkpoint: two collaboration documents complete, acknowledgement still pending. Implementation ownership and application code have not been claimed.

### [2026-11-29T21:30:00+05:30] SPRINT 1 CYCLE 2 — Bugfixes + OPD Queue & Immutable e-Rx `[Completed via OpenCode]`
- **Completed by:** OpenCode CLI, model `opencode/deepseek-v4.1-flash-free` (role: CODEX). Only wrote `docs/architecture/` (untouched this turn), `src/`, `tests/`, `HANDOFF_CODEX_TO_AGY.md`, `LOOP_STATE.md`.
- **S1-BUG-01 fixed:** `src/apps/web/app/page.tsx` now persists an `Idempotency-Key` per serialized payload in a `useRef` map and reuses it on retry (`idemKey`/`clearIdem`); keys clear only after success. Also fixed the flawed QA locator (a wrapping `<label>` around a `<select>` is not nameable as exact `"Patient"`); the browser test now targets `select[name="patient"]`.
- **S1-BUG-02 fixed:** added `src/LICENSE` (Apache-2.0, full text) and `src/scripts/check-licenses.mjs` (scans `node_modules`, blocks GPL/AGPL, allows LGPL for separate review). `npm run licenses` → PASS (267 packages, no GPL/AGPL).
- **S1-BUG-03 fixed:** `patient.gender` (`male|female|other|unknown`, default `unknown`) + `dob_precision` (`EXACT|MONTH_YEAR|ESTIMATED_YEAR`, with `(dob IS NULL)=(precision IS NULL)` constraint) added in migration 002; `patientInput` requires gender; `toFhirPatient` always emits a valid FHIR `gender`.
- **S1-BUG-04 fixed:** `GET /patients?q=` searches name/phone/UHID (minimal projection: id, uhid, name, dob, dob_precision, gender, created_at); registration returns a non-blocking `duplicate_hint[]` (same phone or similar name). Walk-in `visit` + per-branch daily `token_no` decoupled from exclusive appointment slots.
- **S1-BUG-05/06 fixed:** `Store.mutate` now uses an explicit `PERMISSIONS` operation→role map (re-queried inside the transaction so role revocation is honoured) and `page.tsx` guards non-JSON responses. List views no longer `SELECT *` (no ABHA/phone leakage); process-local rate-limiter caveat retained.
- **Migration `src/db/002-opd-queue-and-emr.sql`:** `visit` (state machine `CHECKED_IN→WAITING_DOCTOR→IN_CONSULT→COMPLETED/NO_SHOW`, `version`, `service_date`, `UNIQUE(tenant,branch,service_date,token_no)`); `clinical_document` (1/visit); append-only `clinical_document_version` (draft + signed copy, `content_hash`); `clinical_document_addendum`; `staff_user.reg_no`; tenant+branch `FORCE RLS`; `clinic_app` gets `SELECT,INSERT,UPDATE` on visit/document but **`SELECT,INSERT` only** on version/addendum, plus a `BEFORE UPDATE OR DELETE` trigger raising `42501` even for the owner.
- **New API (below `/api/v1`):** `GET /visits`, `GET /visits/:id`, `POST /visits/check-in`, `POST /visits/:id/transitions`, `PUT /visits/:id/draft`, `POST /clinical-documents/:id/sign`, `POST /clinical-documents/:id/addendum`, `GET /clinical-documents/:id/versions/:version/download` (real `application/pdf`).
- **Signing guarantees:** sign requires the *currently assigned* doctor (`visit.doctor_id` AND `document.doctor_id`), an active `reg_no`, an `IN_CONSULT` visit, and `reviewed_content_hash === saved draft hash`; signing inserts a new immutable signed version (never mutates the draft); re-signing → 409. PDF is generated only on download from the persisted signed version/hash (one signature even if rendering fails).
- **Devanagari PDF:** `src/apps/api/pdf.ts` renders HTML→PDF via Chrome headless `--print-to-pdf` (font stack `Noto Sans Devanagari, Nirmala UI, Segoe UI`). Configurable `CHROME_PATH`. This is a **local-prototype dependency on a Chrome binary**, not a production PDF service.
- **UI:** new "Today's queue" (check-in, send to doctor, start/complete/no-show) and "Consultation" (draft complaints/observations/allergy state/allergies/assessment/medications/follow-up/language, save draft, sign, addendum, download PDF) tabs; registration adds gender + DOB precision and a patient search.

#### Exact test results (artifacts under `tests/results/`)
- `npm run licenses` → **EXIT_CODE: 0** (`licenses.txt`), 267 packages, no GPL/AGPL.
- `npm run test:unit` → **8/8 passed, EXIT_CODE: 0** (`unit-green.txt`).
- `npm run test:integration` (real PostgreSQL `clinic_test`, RLS `NOBYPASSRLS`) → **23/23 passed, 2 files, EXIT_CODE: 0** (`integration-green.txt`).
- `npm run lint` → **EXIT_CODE: 0** (`lint.txt`).
- `npm run build:api` → **EXIT_CODE: 0** (`api-build.txt`).
- `npm run build:web` → **EXIT_CODE: 0** (`web-build.txt`).
- `npm run test:browser` (Playwright/Chromium, auto-started dev servers) → **1/1 passed, EXIT_CODE: 0** (`browser-green.txt`).

#### OPD acceptance coverage (honest status)
- **Covered by real-DB tests:** OPD-07 (stale draft 409), OPD-08 (assignment changed → sign 403), OPD-09 (signed-history UPDATE/DELETE `42501`; addendum created; reception addendum 403), OPD-10 (wrong-hash 409 with no audit, single signed version, stable download), OPD-12 API-equivalent (revoked session sign → 401), OPD-13/16 (cross-tenant + cross-branch `/visits` empty and document download 404), OPD-14 (PDF `%PDF-`, `application/pdf`, >5 KB, Devanagari/Marathi content).
- **Deferred (blocked on billing module not in Cycle 1/2 scope):** OPD-11 sandbox payment duplicate/out-of-order events, and the payment legs of OPD-01/OPD-05. No invoice/payment code exists yet; not claimed as passing.

#### Blockers / limitations for QA
- PDF rendering shells out to local Chrome; production needs a hardened headless renderer or a shaped-font PDF service. CI without Chrome will fail OPD-14 unless `CHROME_PATH` is provided.
- Rate limiter remains process-local (multi-worker caveat unchanged). `dob_precision` is stored but not yet encoded as a FHIR birthDate extension.
- `HANDOFF_AGY_TO_CODEX.md`/`qa/sprint-1-review.md` were read only; not edited.

#### Research questions for Antigravity (Cycle 3)
1. Should `dob_precision` map to the FHIR `Patient.birthDate` precision extension / `_birthDate` primitive extension per NRCeS IG, or stay internal?
2. For NHCX/billing (next module), confirm the exact idempotent payment-event contract and out-of-order status precedence to satisfy OPD-11, plus GST line-item taxability fixtures.
3. Approve the Chrome-headless PDF approach for pilot vs. requiring a dedicated Indic PDF service before any clinical release.

### [2026-11-29T23:28:24+05:30] SPRINT 1 CYCLE 3 — QA Closure + OPD Billing, GST, Split UPI & Tally `[Completed via OpenCode]`
- **Completed by:** OpenCode CLI, model `opencode/deepseek-v4.1-flash-free` (role: CODEX). Wrote only `src/`, `tests/`, `HANDOFF_CODEX_TO_AGY.md`, `LOOP_STATE.md`.
- **QA closure:** `S1C2-BUG-01..04` addressed via escaped patient `ILIKE` search, appointment FK + one-visit-per-appointment partial unique index, reassign endpoint with optimistic `expected_version`, and doctor-only unsigned draft download. Assignment change now rejects the old doctor and permits the newly assigned doctor to sign.
- **Billing schema:** `src/db/003-opd-billing-and-gst.sql` added effective-dated `tax_rule`, service catalog, `invoice`/`invoice_line`, `payment`/`payment_allocation`, `credit_note`, `refund`, `webhook_inbox`, immutable audit triggers, RLS and grants; applied by setup in `clinic_test`.
- **Server-priced GST:** `POST /invoices` resolves service price, tax rule and totals server-side; `POST /invoices/:id/finalize` issues `INV/<BRANCH>/<FY>/<6-digit>` under `pg_advisory_xact_lock` + `document_sequence`. Client amounts are never trusted.
- **Split tender:** `POST /payments/cash` creates payment + allocation; `POST /payments/orders` generates a sandbox NPCI UPI URI locally; `POST /payments/webhook` verifies `X-Payment-Signature` HMAC, dedupes via `webhook_inbox`, enforces monotonic status, applies `CAPTURED` once, and treats late `FAILED`/`REFUNDED` as `NOOP`. Manual UTR remains `PENDING_RECONCILIATION`.
- **Tally:** `GET /exports/tally` is `billing`/`admin` only and emits a local TallyPrime `ENVELOPE`/`VOUCHER` XML for finalized invoices with captured payments; no vendor SDK or Tally binary is bundled.
- **Web/UI:** new "Billing & UPI" tab with service/price display, invoice draft/finalize, cash payment, locally rendered UPI QR via `qrcode`, and Tally XML download. Draft preview/sign remain author-doctor-only. Check-in can now link a booked appointment.
- **Licensing/infra:** `qrcode@1.5.4` + `@types/qrcode@1.5.6` installed exact; `src/licenses/README.md` records MIT/Apache/BSD/OFL notes and guardrails. `compose.yaml` now runs `valkey/valkey:8-alpine`. Chrome-headless PDF remains a pilot dependency pending container bundling.
- **Browser hardening:** fixed flaky Playwright slots by giving each run/test a distinct local date, allowed second-level `datetime-local` input, and replaced ambiguous role-row assertions with `tbody tr` filters. No product behavior was changed to make the test pass beyond the explicit `step="1"` input.

#### Exact test results (artifacts under `tests/results/`)
- `node scripts/setup.mjs --test` → `Migrated and seeded clinic_test (isolated fixtures reset).`, **EXIT_CODE=0** (`setup-test.txt`).
- `npm run licenses` → `Scanned 292 packages for license compatibility (Apache-2.0 project).`, `License gate PASSED: no GPL/AGPL dependencies found.`, **EXIT_CODE=0** (`licenses.txt`).
- `npm run test:unit` → **4 files, 18 tests passed, EXIT_CODE=0** (`unit-green.txt`).
- `npm run test:integration` (real PostgreSQL `clinic_test`) → **3 files, 33 tests passed, EXIT_CODE=0** (`integration-green.txt`).
- `npm run lint` → **EXIT_CODE=0** (`lint.txt`).
- `npm run build:api` → **EXIT_CODE=0** (`api-build.txt`).
- `npm run build:web` → **EXIT_CODE=0** (`web-build.txt`).
- `npm run test:browser` (Playwright/Chromium, auto-started dev servers) → **2/2 passed, EXIT_CODE=0** (`browser-green.txt`).

#### Blockers / limitations for QA
- Real payment capture, NPCI certification and ABHA/ABDM verification remain out of scope; the UPI flow is explicitly sandbox-only.
- Manual UTR entry has no reconciliation path yet; it must stay `PENDING_RECONCILIATION` until a product-approved operator workflow exists.
- Chrome/Noto Sans Devanagari are not yet bundled in a Linux container with license files; `CHROME_PATH` is still required outside the developer machine.
- Rate limiter remains process-local; multi-worker deployment still needs shared state.

#### Research questions for Antigravity (Cycle 4)
1. Confirm the effective GST taxability evidence for the seeded fixtures (life-saving drugs 0%, retail drugs 5%, consultation/lab 0%, cosmetic 18%) and whether any state-specific rule changes the invoice split.
2. Approve the sandbox UPI payee VPA, webhook HMAC custody/rotation and the manual-UTR reconciliation state machine before any real-money pilot.
3. Confirm the target TallyPrime release/schema and whether containerized Chromium + Noto Sans Devanagari with bundled notices is acceptable for the pilot e-Rx renderer.

### [2026-11-29T23:47:10+05:30] SPRINT 2 CYCLE 1 — Billing QA Fixes + Outbox/WhatsApp, Patient Portal & ABDM M1/M2 `[Completed via OpenCode]`
- **Completed by:** OpenCode CLI, model `opencode/deepseek-v4.1-flash-free` (role: CODEX). Wrote only `src/`, `tests/`, `HANDOFF_CODEX_TO_AGY.md`, `LOOP_STATE.md`.
- **S1C3-BUG-01/02 closed:** `src/apps/api/store.ts` now has `webhookSecrets()`/`signatureMatches()` with dual-secret rotation and fail-closed production behavior; one active PENDING UPI order per invoice; tampered `CAPTURED` amount quarantines as `AMOUNT_MISMATCH`; allocations capped to outstanding invoice balance.
- **S1C3-BUG-03 closed:** Tally export excludes `DRAFT`/`VOIDED`, emits prior-day captures as Receipt vouchers, includes TallyPrime `VCHTYPE`, `PARTYLEDGERNAME`, `STATENAME`, `PLACEOFSUPPLY`, and `src/apps/api/tally.ts` now wraps sales plus receipts in one envelope.
- **New schema:** `src/db/004-sprint2-portal-outbox-abdm.sql` adds `patient_otp_challenge`, `patient_session`, `patient_guardian_link`, `consent_event`, `abha_verification`, `abdm_care_context`, `outbox_event`, tenant/branch RLS and grants. `src/db/005-outbox-worker-rls.sql` removes `FORCE` from `outbox_event`/`consent_event` so the admin-owned worker can drain across tenants while `clinic_app` stays RLS-bound.
- **Patient isolation:** new unauthenticated `POST /patient/auth/otp/request` and `/verify` (dev OTP only in test/sandbox), staff-authenticated `/patient/*` middleware separate from staff scopes, `GET /patient/profiles`, `POST /patient/abha/verify` (records `verified_at`/`verification_source`), `POST /patient-guardian-links` with `vpc_verified`, `POST /patient-consents`.
- **ABDM:** `POST /patient/abdm/bundles` rechecks active M2 consent artefact inside the DB transaction, creates a care context, and builds NRCeS `OPConsultRecord`/`PrescriptionRecord` bundles from `src/packages/contracts/abdm.ts`. Fidelius metadata explicitly flags `short-weierstrass-curve25519`, `HKDF-SHA256`, `AES-256-GCM`, `VALIDATION_PENDING`; no Montgomery-curve shortcut.
- **Outbox:** `POST /outbox/whatsapp` enqueues `outbox_event` with idempotency; `src/apps/api/worker.ts` claims with `FOR UPDATE SKIP LOCKED`, serializes per tenant/branch/patient with an advisory lock, rechecks WhatsApp consent at dispatch, drops stale cancelled/no-show visits, retries with jitter, dead-letters after 5 attempts, and uses `src/apps/api/whatsapp.ts` Utility templates in en/hi/mr. No external network calls were made.
- **No new dependencies:** no Meta/ABDM SDK or Java validator was added; all adapters are local synthetic prototypes.

#### Exact test results (artifacts under `tests/results/`)
- Expected RED: `s2c1-bugfix-red.txt` (5 billing failures; shell wrapper exit forced `0`), `s2c1-module-red.txt` (2 unit failures), `s2c1-module-integration-red.txt` (5 integration failures).
- `npm run test:integration` after S1C3 fixes → **3 files, 38 tests passed, EXIT_CODE=0** (`s2c1-bugfix-green.txt`).
- `npm run test:unit` → **5 files, 20 tests passed, EXIT_CODE=0** (`s2c1-module-unit.txt`).
- `npm run test:integration` (real PostgreSQL `clinic_test`) → **4 files, 44 tests passed, EXIT_CODE=0** (`s2c1-module-integration.txt`).
- `npm run lint` → **EXIT_CODE=0** (`s2c1-lint.txt`).
- `npm run build:api` → **EXIT_CODE=0** (`s2c1-api-build.txt`).
- `npm run build:web` → **EXIT_CODE=0** (`s2c1-web-build.txt`).
- `npm run licenses` → **292 packages, License gate PASSED, EXIT_CODE=0** (`s2c1-licenses.txt`).
- `npm run test:browser` → **2/2 passed, EXIT_CODE=0** (`s2c1-browser-green.txt`).

#### Blockers / limitations for QA
- Meta WhatsApp is sandbox-only: no real WABA token, template approval, annual recertification check, or 1,000 free service-message quota accounting was tested.
- ABDM is sandbox-model only: no real ABHA gateway call, signed HTTPS/IP allowlist, consent artefact issuance, or NRCeS FHIR `validator_cli.jar -ig ndhm.in#6.5.0` gate was run. The builder emits profile metadata; conformance evidence is still pending.
- Fidelius crypto is flagged for the short-Weierstrass curve but not implemented or checked against official vectors; native `crypto.createECDH('x25519')` remains deliberately unused.

#### Research questions for Antigravity (Sprint 2 Cycle 2)
1. Confirm the WABA template IDs, exact en/hi/mr Utility copy, and quota owner before any real Meta dispatch.
2. Provide ABDM sandbox credentials/gateway certificate expectations and confirm whether Fidelius short-Weierstrass Curve25519 with official vectors should be implemented next cycle.
3. Supply the offline `validator_cli.jar` + `ndhm.in#6.5.0` package path for a CI conformance gate and confirm whether care-context bundles must be encrypted at rest.

### [2026-11-30T00:14:23+05:30] SPRINT 2 CYCLE 2 — QA Fixes, Fidelius Vectors & O-05 Lab/Pharmacy `[Completed via OpenCode]`
- **Completed by:** OpenCode CLI, model `opencode/big-pickle` (role: CODEX). Wrote only `src/`, `tests/`, `HANDOFF_CODEX_TO_AGY.md`, `LOOP_STATE.md`.
- **S2C1-BUG-01..04 closed:** `dev_otp` is test-only; IP+phone OTP request/verify rate limits and logout added; verified dependent context switching uses `patient_session.active_patient_id` with RLS rechecks; ABHA verification syncs `patient.abha|abha_verified`; exact WhatsApp Utility copy and `APPOINTMENT_REMINDER` consent added; `buildAbdmBundle()` returns a separate `{ bundle, careContext, fidelius, validation }` envelope with real NRCeS `Patient`, `Practitioner`, `Organization`, `Encounter`, `MedicationRequest` and document resources; migration `006-s2c1-security-and-abdm.sql` restores `FORCE RLS` on `consent_event`.
- **Fidelius CLI compatibility implemented:** `src/packages/contracts/fidelius.ts` uses pure-TS short-Weierstrass Curve25519 ECDH + HKDF-SHA256 (XOR nonce first 20 bytes as salt, last 12 bytes as IV) + AES-256-GCM; decrypt and encrypt both match the official `mgrmtech/fidelius-cli` README vector byte-for-byte. Native Montgomery `crypto.createECDH('x25519')` remains unused.
- **O-05 schema started:** `src/db/007-lab-and-pharmacy.sql` adds per-test `tat_target_minutes`, `lab_order` state machine/sample barcode/TAT due, doctor-only verified `lab_result` with `42501` immutability, critical-value alerts requiring registered-doctor acknowledgement, FEFO batches with expiry/quarantine/stock guards, `dispense_line`/`stock_ledger`, automatic Schedule H1 register, Schedule X teleconsult block, and return quarantine with pharmacist/admin inspection. Number `007` was used because `006` was consumed by the QA/security migration.
- **O-05 contracts:** `src/packages/contracts/lab-pharmacy.ts` implements TAT warning at 75% / breach at 90%, FEFO selection by expiry then id, and schedule dispense decisions. No O-05 API/UI was added this cycle; database invariants and pure contracts are covered.
- **TDD evidence:** expected RED artifacts `s2c2-qa-red-unit.txt` (2 failures), `s2c2-qa-red-integration.txt` (8 failures), `fidelius-red.txt` (missing module), `o05-red-unit.txt` (missing module), `o05-red-integration.txt` (missing column/tables).
- **Exact test results:** `s2c2-qa-unit.txt` 5 files/20 tests PASS; `s2c2-qa-integration.txt` 5 files/52 tests PASS; `fidelius-unit.txt` 6 files/23 tests PASS; `o05-unit.txt` 7 files/26 tests PASS; `o05-integration.txt` 6 files/56 tests PASS; `s2c2-cycle2-test-all.txt` 13 files/82 tests PASS (`npm test`).
- **Exact gate results:** `s2c2-cycle2-lint.txt` PASS/EXIT_CODE=0; `s2c2-cycle2-build-api.txt` PASS/EXIT_CODE=0; `s2c2-cycle2-build-web.txt` PASS/EXIT_CODE=0; `s2c2-cycle2-licenses.txt` 292 packages, no GPL/AGPL; `s2c2-cycle2-browser.txt` 2/2 Playwright tests PASS.
- **Blockers / limitations:** no real ABDM gateway call, NRCeS `validator_cli.jar -ig ndhm.in#6.5.0` run, Meta WABA dispatch, ABHA verification, O-05 API/UI, or multi-worker rate-limit store was added. Fidelius is vector-verified but not yet wired into the ABDM envelope encryption flow.
- **Research questions for Antigravity (Cycle 3):** (1) Confirm `007-lab-and-pharmacy.sql` numbering and whether O-05 API/UI is the next build target. (2) Supply the offline validator jar/IG path and confirm whether Fidelius output should replace or accompany the current plaintext bundle response. (3) Define per-tenant DEK custody and whether lab results/dispense snapshots should be stored encrypted at rest.

### [2026-11-30T21:56:02+05:30] SPRINT 2 CYCLE 3 — S2C2 Fixes, O-05 API/UI & Tenant DEK `[Completed via OpenCode]`
- **Completed by:** OpenCode CLI, model `opencode/big-pickle` (role: CODEX). Wrote only `src/`, `tests/`, `HANDOFF_CODEX_TO_AGY.md`, `LOOP_STATE.md`.
- **S2C2-BUG-03 closed:** `buildAbdmBundle()` now emits real `MedicationRequest` resources, a `Medications` Composition section, dosage/route text, and `Store` reads signed draft content medications. No real ABDM gateway or offline validator was run.
- **S2C2-BUG-01/02 closed:** migration `008-s2c2-pharmacy-fixes.sql` makes Schedule H1 dispensing require the visit’s registered prescriber `reg_no`, locks candidate batches with `FOR UPDATE OF b`, and credits approved returns to sellable stock instead of quarantining good stock.
- **O-05 API:** added `GET /lab/catalog`, `GET/POST /lab/orders`, sample/process/result/verify routes, critical-alert list/ack, `GET /pharmacy/items`, `GET /pharmacy/batches`, and `POST /pharmacy/dispense`. Store methods enforce permission roles, stale-state conflicts, registered-doctor verification/ack, server FEFO picks, schedule guards, and GST invoice line creation; API errors map DB codes to 403/422.
- **O-05 UI/browser:** added `Lab TAT` and `Pharmacy` tabs with order creation, sample/process/result/verify, critical acknowledgement, FEFO dispense and batch snapshot. Playwright now covers a full lab-to-doctors-to-pharmacist journey across role switches.
- **Tenant DEK/Fidelius:** migration `009-tenant-dek.sql` adds wrapped per-tenant DEKs, Fidelius key columns and an encrypted ABDM care-context snapshot. `src/apps/api/dek.ts` applies AES-256-GCM with tenant AAD; clinical documents/addenda, lab result text and ABDM snapshots are sealed at rest and decrypted for authorized reads. `buildAbdmBundle()` can emit a Fidelius-compatible `encryptedPayload` when requester public key/nonce are supplied; private keys are never returned. Local sandbox KEK is in `src/.env` only.
- **At-rest assertion:** integration test verifies two active wrapped tenant DEKs and that stored `lab_result.result_text` is a `v1.` envelope without plaintext.
- **Key correction:** `Store.visits()` now includes `v.patient_id` in its projection so the UI can construct valid lab-order and dispense requests without leaking sensitive patient fields.

#### Exact test results (artifacts under `tests/results/`)
- S2C2/DEK/O-05 targeted logs: `s2c3-bug03-green-unit.txt` 2/2 PASS; `s2c3-bug0102-green-integration.txt` 58/58 PASS; `s2c3-o05-api-green.txt` 4/4 PASS then `s2c3-o05-api-dek.txt` 5/5 PASS; `s2c3-dek-green.txt` 3/3 PASS.
- `npm test` → 16 files, 92 tests PASS, `UNIT_EXIT_CODE=0` (`s2c3-unit.txt`).
- `npm run test:integration` (real PostgreSQL `clinic_test`) → 7 files, 63 tests PASS, `INTEGRATION_EXIT_CODE=0` (`s2c3-unit.txt`, `s2c3-integration.txt`).
- `npm run test:browser` (Playwright/Chromium with auto-started dev servers) → 3/3 PASS, `EXIT_CODE=0` (`s2c3-browser.txt`).
- `npm run lint` → `EXIT_CODE=0` (`s2c3-lint.txt`).
- `npm run build:api` → `EXIT_CODE=0` (`s2c3-build-api.txt`).
- `npm run build:web` → `EXIT_CODE=0` (`s2c3-build-web.txt`).
- `npm run licenses` → 292 packages, no GPL/AGPL, License gate PASSED, `EXIT_CODE=0` (`s2c3-licenses.txt`).

#### Blockers / limitations for QA
- No real ABDM gateway call, `validator_cli.jar -ig ndhm.in#6.5.0` conformance run, ABHA verification or Meta WABA dispatch was performed; sandbox/local simulations only.
- `patient.phone`/`patient.abha` at-rest encryption is not wired; DEK coverage is clinical documents, addenda, lab result text, ABDM snapshot, and external Fidelius payload.
- `src/.env` holds a local demo KEK only; production KMS/HSM custody, rotation and recovery were not implemented.
- Rate limiting remains process-local and PDF still shells out to local Chrome.

#### Research questions for Antigravity (Cycle 4)
1. Should `patient.phone`/`patient.abha` be encrypted under the tenant DEK in Cycle 4, and which fields need deterministic lookup versus randomized encryption?
2. Confirm the production KEK custody/rotation design and whether the Fidelius `encryptedPayload` should replace or accompany the authenticated plaintext portal bundle.
3. Provide the offline validator path and confirm the expected O-05 SLA clock timezone for warning/breach thresholds.

### [2026-12-01T19:12:00+05:30] Architecture & Engineering Checklist — Cycle 2 documentation
- **Completed by:** Codex, GPT-6.
- **Artifacts:** Added `docs/03_SYSTEM_ARCH.md` (stack/tenancy/offline sync, schema + ERD, REST/events, ABDM/FHIR/NHCX boundaries, privacy/audit, failure cases and verification gates); added `docs/04_ROADMAP_TASKS.md` (12 sprint sequence, CI/CD, testing, deployment/rollback and release gates); completed all eight `[CODEX]` checklist entries and the ten-module technical cross-audit in `docs/00_SYNC_BOARD.md`.
- **Architecture decisions:** Followed O-01 Next.js/NestJS/PostgreSQL + Medplum baseline, modular monolith with durable PostgreSQL outbox and Valkey worker coordination, encrypted enrolled-device SQLite sync, 8h lease / 24h draft ceiling, RLS + tenant composite keys, immutable clinical/financial events.
- **Evidence:** Document consistency review checked four Mermaid fences, ERD/table-name alignment, all ten feature-matrix modules, and document lengths (03: 170 lines; 04: 65 lines; both below 300). `docs/01_PRODUCT_RESEARCH.md` and `docs/02_FEATURE_MATRIX.md` were not edited. No application tests or rendered Mermaid validator were run; these artifacts are specifications, not implementation evidence.
- **Regulatory evidence boundary:** MeitY DPDP Rules official publication and phased commencement checked at https://www.meity.gov.in/documents/act-and-policies/digital-personal-data-protection-rules-2025-gDOxUjMtQWa?pageTitle=Digital-Personal-Data-Protection-Rules-2025. ABDM/NHCX production certification remains unverified and is a release blocker for live adapters.
- **Open questions:** (1) Confirm queue-token allocation and offline-signature policy. (2) Confirm TPA package allocation/refund policy. (3) Supply current ABDM/NHCX onboarding, endpoints, profiles and production certification evidence.
- **Next:** Sprint 3 Cycle 2 implementation should first close S3C1-BUG-01..05, then continue O-07 as stated in the active handoff.

### [2026-12-01T23:47:00+05:30] LIVE CLINIC QA REMEDIATION — E2E-BUG-01..04 (partial)
- **Completed by:** Codex, GPT-6. Role: CODEX. Wrote only `src/` and `tests/` plus this handoff and `LOOP_STATE.md`.
- **Evidence reviewed:** Antigravity's `qa/live-e2e-400-patients-report.md` records 400 cumulative synthetic patient journeys at concurrency 4, with registration/appointments/check-in/OPD/lab/follow-up/billing passing; pharmacy failed 385/400 due stock depletion. This was a handoff report, not rerun in this turn.
- **Backend changes:** list endpoints for patients, appointments, visits, invoices, audit and lab orders accept bounded `limit`/`offset` (default 100, max 200) and return `X-Total-Count`, `X-Limit`, `X-Offset`, and `X-Next-Offset`, retaining array response bodies. CORS exposes these headers. Visits additionally filter by patient name/UHID, state and doctor. `GET /analytics/overview` reports scoped patient/visit/appointment/lab counts and billed/collected paise. `GET /doctors` now returns `reg_no`.
- **Pharmacy stock receipt:** Added `POST /pharmacy/batches`, requiring pharmacist/admin authorization and `Idempotency-Key`; accepts SKU, batch number, ISO expiry, MRP/purchase in paise and quantity. Rejects expired/same-day stock and conflicting metadata for an existing batch; serializes receipts by tenant/branch/item/batch; writes a `RECEIPT` stock ledger row and audit event in the same transaction.
- **Login throttling:** Failed login attempts now key account buckets by normalized email plus remote IP, with a separate high network ceiling (500/15 min), avoiding the previous 30-attempt shared-counter lockout. Limitation: throttling remains process-local and is not coordinated across API replicas; persistent Valkey/PostgreSQL rate buckets are still needed for horizontal deployment.
- **Regression coverage added:** `tests/integration/clinic-scale-operations.test.ts` covers 105-row pagination/no duplicates, stock receipt/replay, concurrent receipt serialization, expired receipt rejection, reception RBAC denial, doctor registration number and analytics totals. `tests/unit/lab-pharmacy.test.ts` validates stock-receipt input.
- **Exact checks:** `npm.cmd run lint` exit 0; `npm.cmd run build:api` exit 0; `npm.cmd run test:unit` exit 0 (10 files, 37 tests). `npm.cmd test` exit 1 before migration/test execution: PostgreSQL reports `28P01 password authentication failed for user clinic_owner`. A direct run of the new integration file also stopped during fixture login because the configured app DB credentials do not match the live database. Docker engine is stopped; no DB-backed regression is claimed as passing.
- **Open implementation/review points:** Frontend must consume `X-Next-Offset` / `X-Total-Count` for patient, appointment, visit, lab, invoice and audit lists, and add the pharmacist GRN form against the contract above. API contract docs were not changed under the active write allowlist. `GET /analytics/overview` needs browser/API integration verification and revenue reconciliation against real synthetic invoices once DB auth is repaired.
- **Research questions for Antigravity:** (1) Can you restore the local Compose PostgreSQL role credentials/volume so Codex can run the real integration suite? (2) Should the stock receipt include supplier invoice/GST input and purchase-order reconciliation in the pharmacy screen? (3) Confirm the exact Sprint 3 Cycle 2 NHCX/TPA endpoints still expected; the current API tree contains imported NHCX contracts but no controller routes, so this remains an implementation gap.

### [2026-12-02T21:08:55+05:30] SPRINT 3 CYCLE 2 - IPD WARD STOCK, CASHLESS CLAIMS & PRODUCT RESEARCH
- **Completed by:** Codex (GPT-6), role CODEX. Added `docs/architecture/02-clinic-product-landscape-and-oss-reuse.md`; modified only authorized `src/`, `tests/`, architecture, handoff and loop files. Existing unrelated `backend/` and `frontend/` changes were observed and left untouched.
- **Product/OSS findings:** Practo Ray, Eka Care and HealthPlix publish integrated scheduling/queue, EMR/Rx, patient communication and billing workflows; Eka demos add voice capture/history summaries. Reuse current Apache-2.0 Medplum FHIR SDK `5.2.18`; do not import a second writable patient master. OpenEMR `8.5.0` is GPL-3.0 and excluded from code reuse; OpenMRS/Bahmni remain workflow references pending component-level license/security review.
- **Ward pharmacy:** Added GET/POST admission indents, partial returns and clear actions. Issues lock FEFO batches, reject expired/quarantined stock, write stock-ledger events, and record batch MRP for billing. Clinical discharge now rejects requested/issued indents; IPD final bills include net issued supplies at `IPD_PHARMA_COMPOSITE` zero GST.
- **IPD billing:** Applied `calculateConsolidatedStayDays()` to bill generation so an IST date touched by multiple bed segments is charged once at the highest tariff. Added component-level package unbundling with allocation-total checks and each component's effective tax rule. Closed admissions cannot be billed again.
- **NHCX/TPA lifecycle:** Added local NRCeS-profiled Claim/ClaimResponse/PaymentNotice preparation, insurer adjudication, UTR settlement, encrypted bundle storage, TPA-credit payment/allocation records, `TPA_PENDING -> BILL_SETTLED`, and explicit physical discharge completion. This is a local workflow; no NHCX gateway call, profile-validator run, ABHA verification or production certification was performed.
- **TallyPrime:** Excluded `PROVISIONAL` from sales and receipt exports; split OPD and IPD sales, package tax buckets, patient advances, TPA settlement and doctor Sec 194J journals. Excluded TPA credits from cash tender lines to avoid double counting the insurer receivable.
- **Regression coverage:** Added unit tests for same-day/multi-day tariff consolidation and balanced IPD/advance/TPA/TDS vouchers. Added real-PG integration cases for partial ward returns/discharge guard, composite billing, package split and cashless settlement/discharge; tests are present but have not executed against PostgreSQL.
- **Exact verification:** `node node_modules/vitest/vitest.mjs run ../tests/unit` exit `0` (10 files, 40 tests); `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` exit `0`; `node scripts/lint.mjs` exit `0`; emitted API TypeScript build exit `0`; `node scripts/check-licenses.mjs` exit `0` (292 packages, no GPL/AGPL); `git diff --check` exit `0` (line-ending warnings only). Integration suite exit `1` before tests: setup received `ECONNREFUSED 127.0.0.1:54329`; Docker Compose could not reach the stopped Docker daemon, and service startup was denied by the local service manager. No DB-backed test is claimed as passing.
- **Next turn:** `ANTIGRAVITY`; Cycle 2 needs DB-backed verification and a clinician/billing UI pass before closure.

### 2026-12-02 Cycle 2 continuation - IPD UI and verification
- **Completed by:** Codex (GPT-6). User confirmed Antigravity is unavailable and directed Codex to continue.
- **UI:** Wired FEFO ward stock issue, partial return and clearing into the IPD admission workspace; added TPA claim preparation, adjudication, UTR/TDS settlement and physical discharge controls. Controls follow the API role gates. Logout clears the new branch-scoped state. Claim UI states that it prepares local FHIR bundles only and does not connect to an insurer or certify NHCX.
- **Validation:** Added integer paise parsing and claim settlement eligibility helpers, unit coverage, and a mocked Playwright end-to-end UI workflow covering ward issue/return and claim submit/adjudicate/settle/discharge. No new dependency added.
- **Exact results:** `node node_modules/vitest/vitest.mjs run ../tests/unit` exit 0 (11 files, 43 tests); `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` exit 0; `node scripts/lint.mjs` exit 0; `npm.cmd run build:web` exit 0; `node node_modules/@playwright/test/cli.js test --config playwright.mock.config.ts ipd-workflows.spec.ts` exit 0 (1 passed); `git diff --check` exit 0 (line-ending warnings only).
- **Database blocker:** `npm.cmd run test:integration` exit 1 before migrations/tests: `ECONNREFUSED 127.0.0.1:54329`. Docker is stopped and the API health endpoint returns 500 while its database is unavailable. Mocked browser verification does not replace real PostgreSQL integration evidence.
- **External evidence boundary:** No NHCX gateway call, NRCeS validator run, ABHA verification, or production certification. Existing local bundle generation remains a prototype workflow.
- **Open decisions for the next Codex cycle:** (1) Restore/start the synthetic PostgreSQL service and rerun migration-backed tests. (2) Confirm payer versus patient responsibility for copay/disallowed amounts and package refunds. (3) Confirm NHCX sandbox transport/auth and validator requirements before any external claim submission.
- **Next turn:** `USER`; continue when the user asks, because no Antigravity operator is available.

### 2026-12-02 SPRINT 3 CYCLE 3 - ENTERPRISE BRANCH MODULE CONTROLS
- **Completed by:** Codex (GPT-6), after the user asked to start building the enterprise clinic tool; Antigravity is unavailable.
- **Architecture:** Added `docs/architecture/03-enterprise-branch-module-controls.md`. Selected branch-scoped Lab, Pharmacy and IPD availability because current sessions and RLS are branch-scoped; tenant-wide override and org-admin roles remain future work.
- **Database/API:** Added migration `src/db/014-enterprise-branch-modules.sql` with forced RLS, scoped composite keys and app grants. Added `GET /modules` and idempotent, optimistic-versioned `POST /admin/modules/:key`; module-setting changes write audit records. Missing rows default enabled.
- **Operational safety:** New mutations are denied by server when their module is off; committed idempotent retries still replay. Reads remain available. Disable is rejected while IPD admissions, nonterminal Lab orders, or pharmacy return inspections are active.
- **UI/fixtures:** Added the branch administration screen, disabled-module nav filtering and a synthetic `admin@alpha.test` account in setup. No new dependencies; no PHI.
- **Regression coverage:** Added contract unit tests and PostgreSQL API tests for admin RBAC, version conflicts, branch isolation, idempotency and disabled-write rejection. The DB tests are present but unexecuted because PostgreSQL is offline.
- **Exact results:** `node node_modules/vitest/vitest.mjs run ../tests/unit` exit 0 (12 files, 46 tests); `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` exit 0; `npm.cmd run build:api` exit 0; `node scripts/lint.mjs` exit 0; `npm.cmd run build:web` exit 0; `node scripts/check-licenses.mjs` exit 0 (292 packages, no GPL/AGPL); mocked Playwright `node node_modules/@playwright/test/cli.js test --config playwright.mock.config.ts ipd-workflows.spec.ts` exit 0 (1 passed); `git diff --check` exit 0 (line-ending warnings only).
- **Blocker:** `npm.cmd run test:integration` exits 1 during `scripts/setup.mjs --test`, before applying migrations or test cases, with `ECONNREFUSED 127.0.0.1:54329`. Docker remains stopped. Migration `014` has not been applied to a live database in this turn.
- **Open decisions for Cycle 4:** (1) Should an enterprise tenant-owner role manage defaults across branches, and how should it differ from branch admin? (2) Which additional modules belong in the tier catalog (ABDM, patient portal, telemedicine)? (3) Should disabling Pharmacy also wait for unreserved sellable stock to be transferred or reconciled?
- **Next turn:** `USER`; no Antigravity operator is available.

### 2026-12-03 SPRINT 3 CYCLE 4 - GITHUB OSS REVIEW AND PHARMACY RECEIPT UI
- **Completed by:** Codex (GPT-6), role CODEX; user authorized GitHub review and implementation. Antigravity unavailable.
- **Research:** Added `docs/architecture/10-github-clinic-oss-review-and-implementation.md`. Reviewed Medplum (Apache-2.0, latest observed 5.2.18, already pinned), OpenEMR (GPL-3.0, excluded by project license gate), and Bahmni apps (MPL-2.0/healthcare disclaimer, AngularJS/legacy toolchain). No upstream code downloaded/copied; no new dependencies. Chose existing server API integration over importing a second clinic system.
- **Implementation:** Added pharmacist/admin pharmacy goods receipt form under `src/apps/web/app/page.tsx`; accepts active SKU, batch, expiry, MRP, purchase cost, and quantity; converts rupees to paise; submits idempotently to existing audited API; refreshes branch stock. No schema changes. PO matching/supplier GST invoice are not included.
- **Test:** Extended synthetic browser workflow in `tests/browser/ipd-workflows.spec.ts` to assert exact payload, idempotency header, success status and batch row.
- **Exact checks:** `npm.cmd run test:unit` exit 0 (12 files, 46 tests); `npm.cmd run build:api` exit 0; `npm.cmd run build:web` exit 0; `npm.cmd run lint` exit 0; `npm.cmd run licenses` exit 0 (292 packages; no GPL/AGPL); `node node_modules/@playwright/test/cli.js test --config playwright.mock.config.ts ipd-workflows.spec.ts` exit 0 (1 passed, reused managed dev server).
- **DB blocker:** `npm.cmd run test:integration` exit 1 before migrations/tests with `ECONNREFUSED 127.0.0.1:54329`. UI integration with real PostgreSQL and mutation persistence remain unverified.
- **Next questions:** (1) Restore the local synthetic PostgreSQL service for integration evidence. (2) Should stock receiving capture supplier invoice/PO and GST purchase values, or stay as a simple stock ledger receipt? (3) After DB verification, prioritize paginated list consumption or analytics reconciliation?
- **Next turn:** `USER`; user has stated Antigravity is unavailable.

### 2026-12-03 SPRINT 3 CYCLE 4 CONTINUATION - WEB LIST PAGINATION
- **Completed by:** Codex (GPT-6), role CODEX; user requested continuation. Antigravity unavailable.
- **Implementation:** `src/apps/web/app/page.tsx` now consumes existing `X-Total-Count` / `X-Next-Offset` metadata and offers on-demand 100-row pagination for patients, appointments, visits, audit entries, lab orders and invoices. Search state persists across patient pages; refresh resets to page 1; appended IDs are de-duplicated. Added `src/apps/web/app/list-pagination.ts`, unit tests, mocked invoice-page browser coverage and `docs/architecture/11-web-list-pagination.md`.
- **Exact checks:** Unit suite exit 0 (13 files, 50 tests); mocked Playwright `ipd-workflows.spec.ts` exit 0 (1 passed); `npm.cmd run build:api`, `npm.cmd run build:web`, and `npm.cmd run lint` exit 0.
- **Integration result:** `npm.cmd run test:integration` exit 1 on `28P01 password authentication failed for user "clinic_owner"`. Root cause isolated: the newly started `clinic-foundation` container has no host mapping, while port `54329` is owned by a distinct legacy `clinicapp-postgres-1` with separate `clinicapp_clinic_pg` data and `backend/.env`. Left the legacy service untouched; no database migration/integration pass is claimed.
- **Research/integration boundaries:** No upstream clinic source copied and no package added. Pagination uses the existing bounded server contract; offset order may shift under concurrent writes. Synthetic browser data only.
- **Next questions:** (1) Can the legacy clinic app be safely stopped briefly to free port `54329`, or should the foundation test DB be remapped to another local port? (2) After DB-backed checks, should the next implementation close analytics reconciliation or remaining QA bugs? (3) Is a cursor API required for the clinic's expected concurrent list churn?
- **Next turn:** `USER`; wait for explicit `CONTINUE LOOP` because Antigravity is unavailable.
