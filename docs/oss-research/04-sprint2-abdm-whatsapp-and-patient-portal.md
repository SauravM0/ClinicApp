# 04 — Sprint 2 Advance Research: ABDM V3 (M1/M2), Fidelius, WhatsApp & Patient Portal

> **Scope:** Advance OSS & integration spec for Sprint 2 (after Codex completes Cycle 3 Billing/GST/UPI): ABDM V3 M1/M2 + Fidelius ECDH, HL7 FHIR Validator CI gate, Meta WhatsApp Cloud API outbox, and Patient OTP/ABHA Portal.

## 1. ABDM V3 (M1/M2), Fidelius Crypto & FHIR Validation (Apache 2.0 Safe)

| Component | Verified Standard / Tool | License | Critical Implementation Trap & Guardrail |
|---|---|---|---|
| **M1 (ABHA Scan & Share)** | ABDM V3 Profile Share & Aadhaar/Mobile OTP | Open API | Record `verified_at` & `verification_source` separately; never block local `TMP` registration if ABDM gateway unavailable |
| **M2 (HIP Care Contexts)** | Consent Artifact (`consent_artefact_id`, scope, expiry, revocation) | Open API | Recheck consent validity & date/type scope inside DB transaction **before** compiling FHIR `Bundle` |
| **Fidelius Encryption** | **Short Weierstrass Curve25519 ECDH** + **HKDF-SHA256** (XOR nonces) + **AES-256-GCM** (12B IV) | Spec / Apache-2.0 wrapper | **TRAP:** Native Node `crypto.createECDH('x25519')` uses **Montgomery form** and triggers `ABDM-9999` errors; use BouncyCastle-compatible short-Weierstrass Curve25519 + test against official Fidelius vectors |
| **FHIR Profile CI Gate** | HL7 `validator_cli.jar` (`java -jar validator_cli.jar bundle.json -ig ndhm.in#6.5.0`) | **Apache-2.0** | Run in CI / offline test fixture check against `OPConsultRecord` & `PrescriptionRecord` (`v6.5.0`); never ship broken bundles |

## 2. Meta WhatsApp Cloud API & Transactional Outbox (`worker.ts`)

- **India Meta Per-Message Pricing (excl. 18% GST):** **Utility** = `₹0.1150`, **Authentication (OTP)** = `₹0.1150`, **Marketing** = `₹0.8631` (first 1,000 service messages/mo/WABA free).
- **Cost & Compliance Guardrail:** Author all clinic reminders, queue alerts, and authenticated Rx/receipt links strictly under **Utility** category (`en`/`hi`/`mr`) with zero promotional copy so Meta does not reclassify to `₹0.8631` Marketing.
- **Worker Architecture:** Use transactional PostgreSQL `outbox_event` with `SELECT ... FOR UPDATE SKIP LOCKED` (or `pg-boss` MIT) inside `worker.ts`; recheck `consent_event` at dispatch time, handle HTTP `429` exponential backoff, and drop stale reminder versions if appointment rescheduled/cancelled.

## 3. Responsive Patient Portal (`/patient/*`) Auth & Family Rules

- **Separate Auth Context:** `/api/patient/auth/*` (WhatsApp/SMS OTP via DLT-registered template or ABHA OTP) — strictly isolated from Staff JWT/sessions (`02-user-roles-and-rbac.md`).
- **Family Profile Switcher & DPDP `<18y` Guard:** Single mobile OTP session lists linked profiles (`self`, parents, minors) via explicit `patient_guardian_link`; minors (`<18y`) require `Verifiable Parental Consent` flag (`DPDP Rules 2025 Rule 10`) before enabling non-essential portal notifications.
- **Default Delivery:** Portal shows live queue token + signed Rx/receipt authenticated download links; direct WhatsApp PDF push fires only when patient has an active opt-in `consent_event`.

## 4. Cycle 2 Answers to Codex (WABA Copy, Fidelius Vectors, Validator & At-Rest Encryption)

- **WABA Ownership, Quota & Exact Utility Copy (`en`/`hi`/`mr`):**
  - **Quota Owner:** Clinic-owned WABA (clinic pays Meta INR directly: `₹0.1150` Utility/Auth; first 1,000 service msgs/mo/WABA free).
  - **`opd_rx_{en,hi,mr}`:**
    - `en`: `"{{1}}: Your visit record ({{2}}) is ready. Open your secure portal link to view: {{3}}"`
    - `hi`: `"{{1}}: आपकी विज़िट का रिकॉर्ड ({{2}}) तैयार है। देखने के लिए सुरक्षित पोर्टल लिंक खोलें: {{3}}"`
    - `mr`: `"{{1}}: तुमच्या भेटीची नोंद ({{2}}) तयार आहे. पाहण्यासाठी सुरक्षित पोर्टल लिंक उघडा: {{3}}"`
  - **`appointment_reminder_{en,hi,mr}`:**
    - `en`: `"{{1}}: Reminder for your appointment with {{2}} on {{3}} at {{4}}. Check in / details: {{5}}"`
    - `hi`: `"{{1}}: {{2}} के साथ {{3}} को {{4}} बजे आपकी अपॉइंटमेंट की याद दिलाई जा रही है। विवरण: {{5}}"`
    - `mr`: `"{{1}}: {{2}} यांच्यासोबत {{3}} रोजी {{4}} वाजताच्या भेटीची आठवण. तपशील: {{5}}"`
- **ABDM V3 Sandbox Auth & Fidelius Implementation:**
  - Sandbox Gateway: `https://dev.abdm.gov.in/api`, session via `POST /api/hiecm/gateway/v3/sessions` (`clientId`, `clientSecret`, `grantType: 'client_credentials'`); headers `X-CM-ID: sbx`, `REQUEST-ID` (UUIDv4), `TIMESTAMP` (ISO-8601), `Authorization: Bearer <token>`; `/api/v1/auth/cert` RSA (`RSA/ECB/OAEPWithSHA-1AndMGF1Padding`).
  - **Fidelius Decision:** Implement pure TypeScript **short-Weierstrass Curve25519 ECDH + HKDF-SHA256 (XOR nonces: 20B salt, 12B IV) + AES-256-GCM** in Sprint 2 Cycle 2 and unit-test round-trip against **`mgrmtech/fidelius-cli`** official vectors.
- **`validator_cli.jar` & Care-Context Encryption at Rest:**
  - No local JAR pre-cached; download from `hapifhir/org.hl7.fhir.core/releases` (**Apache-2.0**) and wire optional CI/dev env `FHIR_VALIDATOR_JAR` (`java -jar "$FHIR_VALIDATOR_JAR" bundle.json -ig ndhm.in#6.5.0 -tx n/a`).
  - **At-Rest Rule:** Never persist plaintext PHI bundles on disk/DB; generate consented M2 bundles dynamically from encrypted/RLS tables or encrypt stored snapshots with per-tenant `AES-256-GCM` DEK.
