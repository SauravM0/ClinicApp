# 03 — API and integration blueprint

Date: 2026-11-29. Proposed contracts; inputs: P-01–P-06 handoff. External endpoint versions must be confirmed in provider sandbox before implementation.

## REST contracts
OpenAPI-generated client; `/api/v1` for business APIs, separate `/api/admin/auth/*` and `/api/patient/auth/*` session audiences. Staff sessions hold validated tenant/active branch; patient sessions hold explicit patient/dependent grants. Never derive access from a URL ID alone.

| Endpoint | Command / response | Guard |
|---|---|---|
| POST /patients | Registration; 201 + id/version | Demographic permission; duplicate suggestions never auto-merge |
| GET /patients?cursor=... | Scoped keyset results | Minimal fields, no unrestricted phone enumeration |
| POST /appointments | 201 confirmed or 409 allocation conflict | Transactional resource exclusion |
| POST /visits/{id}/transitions | expected_version, target_state, reason | Allowed transition, assignment, branch scope |
| POST /clinical-documents/{id}/sign | expected_version, content_hash | Current verified doctor; step-up authentication |
| POST /clinical-documents/{id}/addenda | New version linked to original | Original remains immutable |
| POST /pharmacy/dispenses | Rx and batch quantities | Lock balance, check expiry/quarantine, append ledger |
| POST /invoices/{id}/finalize | 200 frozen invoice and number | Locked fiscal counter and financial validation |
| POST /payments/orders | Gateway order, opaque reference | Server calculates amount and merchant mapping |
| POST /payments/{id}/refunds | 202 pending + status resource | Approval, reserve refundable balance before provider call |
| GET /events/queue | SSE with event id | Branch-scoped; reconnect snapshot on expired cursor |
| POST /sync/operations | Per-operation accepted/conflict/rejected | Revalidate permissions, payload hash and base version |
| POST /session/active-branch | New scoped session | Membership check; revoke old scope/streams |

Require `Idempotency-Key` on money/stock/booking commands. Scope keys by tenant, actor, endpoint and key; persist request hash + response atomically with effect. Same key/different payload returns 409. Use If-Match/expected_version; stale writes return 409 or 412 with current version and safe conflict metadata. Errors: `{code,message,field_errors,request_id,retryable}`; no PHI in errors. 401 unauthenticated, 403 forbidden, 404 inaccessible resource, 422 invalid command, 429 quota, 503 transient dependency.

## Durable integrations
Domain transaction commits state + audit + outbox. Workers claim jobs with bounded leases and SKIP LOCKED; retry exponential backoff/jitter, record attempts, dead-letter after configured limit. Crash after provider acceptance is resolved through provider idempotency/reference lookup, not blind resend.

Webhook flow: enforce size/rate limits → verify raw-body signature → resolve trusted merchant/app mapping → persist deduplicated inbox → acknowledge promptly → async transaction → status reconciliation. ACK only after durable receipt. Reject unverifiable callbacks; quarantine account mismatches. Redact payloads in logs, encrypt retained payload evidence, expire by policy.

```mermaid
sequenceDiagram
  participant UI as Clinic UI
  participant API as API
  participant DB as PostgreSQL
  participant W as Worker
  participant P as Provider
  UI->>API: Command + idempotency key
  API->>DB: State + audit + outbox (one transaction)
  API-->>UI: Committed or pending status
  W->>DB: Claim outbox event
  W->>P: Request + stable provider reference
  P->>API: Signed callback (may repeat)
  API->>DB: Durable unique inbox
  API-->>P: Acknowledge
  W->>DB: Reconcile state + audit
```

## ABDM / ABHA and NHCX
ABHA is optional identity linkage, not the patient PK, proof of consent, or a condition for care. Keep ABHA number/address distinct. Never collect/store Aadhaar OTP or raw Aadhaar solely for local registration. NHA describes consent-controlled exchange, sandbox validation and security audits; NRCeS supplies FHIR R4 profiles. [NHA/MoHFW](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2152537), [NRCeS guide](https://nrces.in/ndhm/fhir/r4/2.0/)

| Stage | Adapter responsibilities | Gate |
|---|---|---|
| M1 identity / Scan & Share | Verify shared profile and callback correlation; patient-assisted match; record provenance | Current sandbox flow, duplicate identity handling, patient can decline |
| M2 HIP | Register/link care contexts, receive consent/health requests, build signed-record FHIR bundles, encrypt and transfer using approved exchange protocol | Valid artifact, purpose/type/date scope, expiry/revocation, request idempotency |
| M3 HIU | Request consent, process asynchronous grant/deny, fetch/decrypt/validate records, retain provenance | Do not import outside consent scope or silently overwrite local records |
| NHCX | Separate claim/preauth/enhancement/settlement state machine and FHIR profiles | Payer/network onboarding; ABDM enablement alone is insufficient |

Store `integration_request(provider,request_id,correlation_id,tenant_id,patient_id,state,expires_at,last_error)`. Authenticate callbacks using the provider's current specified method; a request ID alone is not authentication. Block unrecognized care contexts and wrong-patient consent artifacts. Recheck consent at dispatch and retry. Withdrawal cancels pending exchange; keep legally necessary local records under a separate retention basis.

FHIR mapping: Patient + Practitioner + Organization/Encounter context, Composition/document Bundle, MedicationRequest, DiagnosticReport/Observation and discharge profiles as applicable. Preserve clinical coding system/version/display text. Validate against a pinned NRCeS package/version and golden fixtures. Proposed validator: HL7 Java validator CLI/container outside request path; assess maintained Fidelius-compatible crypto implementation in a separate adapter, with official test vectors. Do not invent ECDH/KDF parameters or implement cryptography from scratch.

ABDM sandbox root returned HTTP 403 in this research environment. Therefore exact current auth endpoints, milestone acceptance criteria, crypto library versions and production onboarding remain explicit integration-spike items; none are claimed verified. Static SDK examples must not become production contracts.

## WhatsApp Business
Use clinic-owned WABA/phone mapping, opt-in evidence, preferred language (`en`, `hi`, `mr`), and revocation checks at send time. Queue reminders by appointment version so rescheduling/cancellation invalidates old messages. Adopt approved utility templates for proactive reminders/document notices; confirm current eligibility, session rules, fees and any Direct Send alternative during onboarding. Meta exposes messages/media APIs; delivery state arrives asynchronously. [Meta platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview), [templates](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-hsm/)

- Default: neutral reminder and authenticated portal link; no diagnosis in template parameters or URL.
- PDF Rx/invoice delivery: patient explicitly chooses document delivery to verified recipient; render exact signed/finalized version, virus-check uploads, use approved media mechanism and private short-lived delivery URL where required.
- Explain in product consent that a downloaded or forwarded WhatsApp PDF cannot be remotely revoked. Prefer authenticated retrieval for sensitive reports and shared family phones.
- Store provider message ID, consent event ID, document version/hash and sent/delivered/failed timestamps. Delivery is not patient acknowledgement; never infer clinical review from a read receipt.
- Retry transient errors only; suppress opted-out recipients. Escalate failed urgent communication through clinic workflow, not endless messaging retries.

## UPI / payment gateway
Create dynamic order/QR with amount and clinic merchant mapping on server. Browser success, screenshots and manually typed UTR are unverified evidence; mark pending until provider reconciliation. Avoid retaining card credentials/UPI PIN.

Razorpay documents HMAC-SHA256 verification of raw payload, event-ID deduplication and out-of-order delivery. Retain previous webhook secret during retry window after rotation. [Webhook validation](https://razorpay.com/docs/webhooks/validate-test)

Verify signature in constant time, then provider account/order/currency/amount. Status reducer must not regress captured → failed on an older event. Unique inbox delivery is not enough: enforce unique payment effect by provider payment ID. Lock payment before refund reservation; use provider idempotency if available, otherwise stable local intent plus lookup and manual reconciliation of uncertain outcomes. Reconcile captured/settled/refunded totals daily; settlements and gateway fees are separate from patient invoice balance. Static QR/cash/manual UTR needs cashier reconciliation and approval.

## Printing, LIS and accounting bridges
| Adapter | Design | Failure handling |
|---|---|---|
| A4 Rx/invoice/report | Server PDF from immutable version; embedded Devanagari font, clinician details, page numbers | Download/OS print dialog; reprints reference same version |
| 58/80mm thermal | Explicit printer profile, receipt layout; test wrap, QR/barcode, margins and Hindi/Marathi rasterization | Browser print for MVP; optional signed local ESC/POS bridge |
| Local print bridge | Outbound mTLS/pairing, tenant/branch/printer allowlist, signed bounded jobs | No public raw socket; job IDs and explicit uncertain/reprint state |
| LIS/HL7 v2/ASTM | Outbound enrolled gateway; durable local spool; message-control-ID dedupe; specimen/test/unit mapping | Acknowledge only after durable spool; quarantine unmatched samples; no automatic clinical sign-off |
| Tally | Versioned export manifest; daily OPD/retail summary and granular IPD/TPA vouchers per P-04 | Stable voucher IDs, preview totals, acknowledgement and retry; credit notes separate |

Physical printing cannot guarantee exactly once after a spool/crash. Display uncertain status before reprint; do not claim financial duplication from a duplicate paper copy. Clinic bridge requires installation, so it is optional alongside the zero-install web product.

## Product questions and acceptance
- Confirm WABA/merchant ownership model, gateway choice, printer models, analyzer vendors and operating systems.
- Confirm document-link default versus PDF opt-in; clinical staff own critical-result escalation, not messaging delivery state.
- Test bad signatures, rotated secrets, duplicate/out-of-order callbacks, unknown merchant, provider timeout after acceptance, consent withdrawal during retry, and Unicode print samples.
