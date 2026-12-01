# System Architecture & Engineering Specification

> Status: implementation specification based on `docs/01_PRODUCT_RESEARCH.md`, `docs/02_FEATURE_MATRIX.md`, and O-01/O-07 handoffs. Deployment and regulatory certification evidence remains a release gate; this document is not a claim of ABDM/NHCX certification.

## 1. Stack and tenancy

### 1.1 Chosen stack

| Layer | Recommendation | Boundary |
|---|---|---|
| Web | Next.js TypeScript PWA; responsive 360–1440px; service worker caches app shell only by default | No persistent clinical PHI in ordinary browser storage. Enrolled clinic workstation mode is a separately authenticated offline capability. |
| API | NestJS modular monolith, REST/OpenAPI as canonical contract; generated typed client; GraphQL deferred | Domains: identity, registry, scheduling, clinical, pharmacy, lab, billing, consent, interoperability, reporting. No direct client-to-DB access. |
| Primary store | PostgreSQL, `timestamptz` UTC, integer paise, UUID IDs, tenant and branch keys on every business row | `FORCE ROW LEVEL SECURITY`; composite tenant FKs; app role is not table owner/BYPASSRLS. Migrations expand/backfill/contract. |
| Queue/cache | Valkey 8 for disposable cache, rate limits and worker coordination; PostgreSQL transactional outbox is durable truth | Never rely on cache/queue for clinical or billing state. `SKIP LOCKED` workers; retries + dead-letter state. |
| Edge sync | Clinic-managed Windows bridge + encrypted SQLite WAL store, per-device key protected by OS credential store; outbound TLS sync | No inbound firewall hole; local device enrollment and 8h lease, 24h maximum draft age. Device unavailable/revoked means no offline access. |
| Files / deploy | Private object storage with tenant-key encryption, short-lived signed URLs; India-region managed PostgreSQL/object store; containerized API/web/workers | Pilot Docker Compose only; production managed HA database, backups, monitoring, restore drills and separate network-off PDF worker. |
| FHIR | `@medplum/core`, `@medplum/fhirtypes`; optional HAPI FHIR validator CLI | Apache-2.0 dependency allowlist; pin exact versions in `src/` manifests/lockfile and preserve LICENSE/NOTICE. No GPL/AGPL code reuse. |

**Why:** the O-01 blueprint chooses Next.js/NestJS/PostgreSQL and Medplum. A modular monolith with outbox workers and a narrow local sync agent keeps transactions and operations tractable. Splitting into distributed services now adds deployment, tracing and consistency overhead without a demonstrated load need. Separate worker processes and isolated integration adapters retain scale-out seams.

### 1.2 Tenant security and offline synchronization

- `tenant_id` is immutable organization scope; `branch_id` scopes operational access. Resolve both from authenticated server-side membership, never trust body/query scope. Staff JWT carries a selected branch but each request revalidates membership/permissions. Branch switching issues a new session context.
- Every tenant table: `tenant_id NOT NULL`; branch-owned table: `branch_id NOT NULL`; FKs include the tenant key. PostgreSQL RLS policy compares rows to `current_setting('app.tenant_id')` and (where applicable) `app.branch_id`; set transaction-local context only after verified auth. A system worker uses a narrowly scoped, audited role and explicit tenant context.
- Organization feature flags gate optional modules; tier changes do not require destructive per-tier schemas. Cross-branch patient lookup is limited by explicit permission and visit context; break-glass is reasoned, time-limited (4h), alerted and audited.
- Edge envelope: `{device_id, lease_id, event_id, idempotency_key, tenant_id, branch_id, actor_id, entity_type, entity_id, base_version, occurred_at_device, captured_at_server, schema_version, payload_ciphertext, payload_hash}`. Device UUID is not authority; server checks active enrollment, lease, role, consent, schema and object version.
- Offline creation uses `TMP-<device-id>-<counter>` references. Server assigns canonical UHID and token atomically on acceptance; aliases remain auditable. Idempotency key unique by `(tenant_id, actor_id, operation, key)`; replay returns original response. No offline final payment, externally delivered message, ABDM push, NHCX claim, final signature or irreversible stock movement.
- Draft sync uses optimistic `base_version`; matching version applies in serializable transaction. Mismatch returns `409` with server version and retained local draft; never last-write-wins on clinical, invoice or inventory records. Server adjudication creates a new version, not overwrite. Retrospective paper entry stores event time and server capture time plus reason.
- Outages: local work is encrypted and visibly marked pending; expired lease blocks access/sync write and requires online reauthentication. No cache eviction of unsynced drafts. Revocation sends device tombstone when reachable; cryptographic key revocation prevents subsequent unlock.

```mermaid
flowchart LR
  C["Clinic PWA"] -->|"online API"| A["NestJS API"]
  C <-->|"enrolled offline drafts"| E["Local sync agent + encrypted SQLite"]
  E -->|"leased idempotent events"| A
  A -->|"transaction + outbox"| P[("PostgreSQL with RLS")]
  P --> W["Valkey-coordinated workers"]
  W --> X["ABDM / NHCX / messaging adapters"]
  A --> O[("Encrypted object storage")]
```

## 2. Database schema and ERD

All IDs are UUID unless noted; all mutable operational tables include `tenant_id`, `created_at`, `created_by`, `updated_at`, `version`; branch-owned rows also include `branch_id`. Use `ON DELETE RESTRICT` for clinical/financial references; legal erasure is controlled pseudonymization subject to retention. Store times in UTC; business dates and expiry use branch `Asia/Kolkata` calendar. PII/PHI values called encrypted below use randomized AES-256-GCM envelopes; blind search uses separate tenant-keyed HMAC indexes. Names shown are logical target entities; reconcile columns with existing migrations before implementation.

```mermaid
erDiagram
  ORGANIZATION ||--o{ BRANCH : owns
  ORGANIZATION ||--o{ USER_ACCOUNT : employs
  USER_ACCOUNT ||--o{ USER_BRANCH_ROLE : assigned
  BRANCH ||--o{ USER_BRANCH_ROLE : scopes
  ORGANIZATION ||--o{ PATIENT : registers
  PATIENT ||--o{ GUARDIAN_LINK : dependent
  PATIENT ||--o{ APPOINTMENT : books
  BRANCH ||--o{ APPOINTMENT : schedules
  APPOINTMENT ||--o| QUEUE_TOKEN : checks_in
  PATIENT ||--o{ ENCOUNTER : receives
  BRANCH ||--o{ ENCOUNTER : hosts
  ENCOUNTER ||--o{ PRESCRIPTION : produces
  PRESCRIPTION ||--o{ PRESCRIPTION_LINE : contains
  BRANCH ||--o{ PHARMACY_BATCH : stocks
  PHARMACY_BATCH ||--o{ STOCK_MOVEMENT : moves
  ENCOUNTER ||--o{ LAB_ORDER : orders
  LAB_ORDER ||--o{ LAB_RESULT : reports
  PATIENT ||--o{ ADMISSION : admitted
  ADMISSION ||--o{ BED_STAY : occupies
  BED ||--o{ BED_STAY : assigned
  PATIENT ||--o{ INVOICE : billed
  INVOICE ||--o{ INVOICE_LINE : itemizes
  INVOICE ||--o{ PAYMENT_ALLOCATION : settles
  PAYMENT ||--o{ PAYMENT_ALLOCATION : allocated
  INVOICE ||--o{ TPA_CLAIM : claimed
  PATIENT ||--o{ CONSENT_EVENT : authorizes
  ORGANIZATION ||--o{ AUDIT_EVENT : records
```

| Table | Required columns / invariants |
|---|---|
| `organization` | `id`, `short_code`, `legal_name`, `tier`, `status`, `default_timezone`; unique short code; tenant root. |
| `branch` | `id`, `tenant_id`, `code`, `name`, `timezone`, `gstin`, `hfr_id`, `address`; unique `(tenant_id, code)` and tenant composite FK. |
| `user_account` | `id`, `tenant_id`, `login`, `password_hash` or external identity subject, `mfa_state`, `status`; unique tenant/login; no reusable patient identity. |
| `role`, `permission`, `user_branch_role` | tenant-scoped or versioned global role catalogue; `(tenant_id,user_id,branch_id,role_id)` unique; permission checks server side; credentials (`nmc_reg_no`, verified state) separately auditable. |
| `patient` | `id`, `tenant_id`, nullable `home_branch_id`, `uhid`, `dob`, `dob_precision`, `phone_cipher`, `phone_hmac`, `abha_cipher`, `abha_hmac`, `abha_verified_at`, `gender`, `status`; unique `(tenant_id,uhid)`; ABHA capture does not imply verification. |
| `guardian_link` | `patient_id`, `guardian_patient_id` or verified guardian identity, `relationship`, `vpc_evidence_ref`, `valid_from/to`, `revoked_at`; no implicit access from family relationship alone. |
| `appointment` | `patient_id`, branch/clinician, start/end UTC, status, source, `idempotency_key`; exclusion constraint prevents conflicting clinician slot where configured. |
| `queue_token` | `appointment_id`, token/date/sequence, state, station, priority, `is_stat`, call timestamps; unique `(tenant_id,branch_id,service_date,token_number)`; state transition audit. |
| `encounter` | patient, branch, appointment, `OPD/IPD/TELECONSULT`, status, clinician, `base_version`, signed version, `occurred_at`, `captured_at`, `is_retrospective`, `retention_policy_id`; locked record changes only by addendum. |
| `clinical_document_version` | encounter, document type, encrypted canonical payload, hash, signer and credential snapshot, signature time, previous version; immutable insert-only. |
| `prescription`, `prescription_line` | encounter, signer, state; medicine code/system + text, dose/route/frequency/duration, language, schedule class, quantity; sign gate requires verified prescriber; telemedicine blocks Schedule X/NDPS. |
| `pharmacy_batch` | branch, product, supplier/GRN, batch no, expiry date, HSN/GST snapshot, received/on-hand/quarantine quantities, MRP; unique lot identity; nonnegative quantity; FEFO index. |
| `stock_movement` | batch, movement type, quantity base units, reference type/id, actor, occurred time, idempotency key; append-only; dispense lock and balance check in one transaction. |
| `pharmacy_dispense`, `dispense_line`, `return_inspection` | prescription/invoice refs; original batch and line quantities/paise; return quantity cannot exceed net dispensed; approved restock only to original batch, opened goods quarantine. |
| `lab_order`, `lab_sample`, `lab_result`, `critical_ack` | encounter, test code, TAT target/due UTC, sample barcode, analyzer message ID/hash, result value/unit/reference range, verifier, critical flag and escalation/read-back timestamps; result draft cannot portal-publish before verify + critical ack. |
| `ward`, `bed`, `admission`, `bed_stay`, `nursing_mar` | bed state and atomic reservation; admission clinical/financial states separate; stay intervals/tariff snapshot; MAR dose, administration outcome and witness; one active stay per bed enforced by partial unique index. |
| `tax_rule`, `invoice`, `invoice_line`, `payment`, `payment_allocation`, `credit_note`, `refund` | effective-dated tax codes/rates and applicability; invoice sequence `(branch,FY)`; all amounts integer paise; snapshots freeze description, tax basis/rate, payer allocation; allocations cannot exceed invoice or payment; payment state monotonic. |
| `tpa_claim` | invoice/admission, payer/policy reference encrypted, claim state, preauth/claim/response refs, requested/approved/disallowed/paid paise, idempotency and external correlation IDs; status changes append events. |
| `consent_event`, `retention_policy`, `audit_event` | purpose, notice/version/language, lawful basis, actor/guardian evidence, granted/withdrawn time; record class, retention deadline, litigation hold; audit actor/action/object/reason/request ID/hash chain, append-only export to WORM. |
| `outbox_event`, `inbox_event`, `device_enrollment`, `sync_event` | durable event envelope, dedupe key, attempts/next retry/dead-letter; inbound provider event unique key; device public key/status/lease; sync base version and resolution. |

**Relationship rules:** every FK involving tenant data is composite `(tenant_id,id)` or equivalent; branch references also prove same tenant. Do not cascade-delete encounters, prescriptions, results, invoices, payments, claims, consent or audit evidence. For uniqueness use normalized values + tenant scope, not global patient identity. Search collisions return candidate review, never auto-merge. Version code systems and effective tax rules.

## 3. API contracts and event architecture

- Canonical API: `/api/v1`; OpenAPI 3.1 document generated from DTOs. REST commands use JSON, UUID, RFC 3339 UTC; responses include `request_id`, resource `version`, and stable error `{code,message,details,retryable}`. Mutations require `Idempotency-Key` (UUID/opaque, retained at least 7 days) and `If-Match` for versioned edits. Authenticated staff endpoints use scoped session/JWT + MFA policy; patient auth is a separate OTP/ABHA context.
- Core routes: `POST /appointments`, `POST /queue/check-ins`, `POST /queue/{id}/transitions`, `POST /encounters`, `POST /encounters/{id}/sign`, `POST /encounters/{id}/addendums`, `POST /prescriptions/{id}/dispense`, `POST /pharmacy/returns`, `POST /lab/orders`, `POST /lab/results/{id}/verify`, `POST /lab/results/{id}/critical-ack`, `POST /admissions`, `POST /admissions/{id}/transfers`, `POST /invoices`, `POST /invoices/{id}/finalize`, `POST /payments`, `POST /claims`, `POST /consents`, `POST /consents/{id}/withdraw`.
- Reads: branch-scoped `GET /patients?query=`, `GET /queue`, `GET /encounters/{id}`, `GET /lab/orders/{id}`, `GET /invoices/{id}`, `GET /claims/{id}`. Patient APIs live under `/api/v1/patient/*` and authorize every patient/dependent object. Never return draft/unverified lab reports or unsigned prescriptions as final records.
- Commands validate tenant/branch/RBAC, consent/purpose, state transition, idempotency and version in one DB transaction. Persist domain rows and outbox event atomically; workers deliver after commit. Conflict `409`, forbidden `403`, invalid clinical/business input `422`, expired authentication `401`; no state-changing GET.
- Real-time lobby board: SSE preferred for one-way updates; WebSocket supported only where bidirectional station interaction is needed. Authenticated short-lived channel ticket binds tenant, branch, board and expiry. Payload allowlist: token number, station, coarse state; no patient name/initials, phone, ABHA, diagnosis. Reconnect uses event cursor and snapshot; event gap triggers fresh snapshot.
- Worker queues: `WHATSAPP`, `SMS_DLT`, `LAB_TAT`, `CRITICAL_ALERT`, `ABDM`, `NHCX`, `TALLY_EXPORT`, `PDF`. PostgreSQL outbox → Valkey notification → worker `SKIP LOCKED` claim; DB is source of truth. Exponential backoff with jitter, bounded retries, dead-letter/manual replay, provider idempotency key. Recheck consent and recipient at send time; messages default to neutral authenticated link; urgent critical alert escalates on no acknowledgement and records read-back.
- Inbound webhooks: verify provider signature, timestamp window and raw-body HMAC; persist unique provider event in inbox before acknowledging; compare amount/currency/reference; replay is no-op; invalid/mismatched event quarantined. Never trust browser redirect as proof of payment.

```mermaid
sequenceDiagram
  participant API
  participant DB as PostgreSQL
  participant Worker
  participant Provider as Provider or Lab
  API->>DB: Validate command + write entity + outbox in one transaction
  DB-->>API: Commit resource version
  API-->>Worker: Notify outbox availability
  Worker->>DB: Claim event with SKIP LOCKED
  Worker->>Provider: Send idempotent request
  Provider-->>Worker: Result / webhook
  Worker->>DB: Deduplicate inbox + append result/audit
```

## 4. Indian interoperability

- ABHA M1: store captured identifier encrypted; separately store verification method, authority response, timestamp and status. Scan & Share requires patient-directed flow and minimum data. An ABHA field or local QR parse is not verification, HIP/HIE participation or certification.
- HFR/HPR: facility and professional registry IDs are separately verified with source, retrieval time and status; NMC/state registration is required for signing workflows. Never infer from free-text registration number.
- HIP/M2: adapter implements current ABDM gateway callbacks, care-context linking/discovery and consent artifacts; external health information uses FHIR R4 NRCeS profiles and Fidelius encryption. O-04 specifies short-Weierstrass Curve25519, HKDF-SHA256, AES-256-GCM; validate official vectors and current ABDM environment requirements. Transmit encrypted content + key material only; no plaintext PHI on external HIP push.
- HIU/M3: request only named purpose/data categories/date range; verify consent artefact signature, expiry and permitted actors before fetch/decrypt; log denial/withdrawal; render received data as external source with provenance, not silently merge into clinician-authored chart.
- FHIR R4 mapping: Patient ← patient/ABHA (ABHA identifier only when verified); Practitioner ← user credential; Appointment ← appointment; Encounter ← OPD/IPD encounter; Observation ← vitals/lab result; Condition ← coded diagnosis; MedicationRequest ← signed prescription; MedicationDispense ← dispense; DiagnosticReport/ServiceRequest ← lab; Composition/DocumentReference ← signed clinical/discharge document; Coverage/Claim/ClaimResponse/PaymentNotice ← payer/claim. Keep `system`, `code`, `display`, version and original text; canonical NRCeS v6.5.0 package is a pinned deployment input. Validate profile/cardinality and terminology; reject invalid release bundle or quarantine for correction.
- NHCX: implement payer workflow as adapter over required NRCeS NHCX FHIR R4 profiles: eligibility/coverage, preauthorization, Claim, ClaimResponse, query/communication, PaymentNotice/remittance. Preserve correlation IDs, consent/legal authority, attachment hashes and payer response provenance. Retries do not duplicate claims. Support legacy PDF packet adapter without representing it as NHCX. Production requires current NHA sandbox tests, onboarding, endpoint/security checks and payer acceptance.
- Capability registry reports `LOCAL_CAPTURE`, `SANDBOX_VALIDATED`, `PRODUCTION_CERTIFIED` per facility/adapter/profile. Feature flags prevent unsupported live operation; retain versioned mapping and conformance evidence.

## 5. Security, privacy and audit

- Threat boundaries: browser/device, clinic LAN, SaaS API, DB, object store, worker and third-party gateway. TLS 1.2+ in transit; managed KMS/HSM KEK wraps per-tenant DEK; AES-256-GCM random nonce, key version and AAD `(tenant_id,table,row_id,field,key_version)`. PII search uses separate tenant HMAC-SHA256 blind index; rotate by dual-read/reindex. Encrypt patient phone/ABHA and clinical documents/results; never log secrets, plaintext PHI, OTP or full ABHA.
- Auth: staff MFA for privileged roles; short-lived access, rotating refresh, secure HttpOnly SameSite cookies; CSRF defenses; patient OTP rate limits and dependent-specific context. Credential status and branch membership checked server-side for every operation. Break-glass reason, scope and expiry mandatory; alert and retrospective review.
- DPDP: clinic is Data Fiduciary for its care purpose; SaaS platform acts as processor under contract unless it determines a separate purpose. Consent record stores granular purpose, notice/version, language, timestamp, channel, guardian evidence and withdrawal; do not treat ABDM consent as blanket DPDP consent or clinical-care legal basis as marketing consent. Apply minimization, purpose limitation and send-time consent checks. Guardian pathway must record verifiable evidence where applicable; age flag alone is insufficient. Withdrawal stops future optional processing; statutory clinical record retention is handled via restrictions/pseudonymization, not destructive deletion. Track Act/Rules commencement by provision and counsel-approved effective date.
- The official November 2025 commencement notification phases provisions: Rules 1,2,17–21 at publication; Rule 4 one year; Rules 3,5–16,22–23 eighteen months. Rule text and later corrigenda must be rechecked before launch; build configurable compliance controls rather than assert all deadlines are already operative. Source: [MeitY DPDP Rules 2025](https://www.meity.gov.in/documents/act-and-policies/digital-personal-data-protection-rules-2025-gDOxUjMtQWa?pageTitle=Digital-Personal-Data-Protection-Rules-2025).
- Retention is record-class/state-configurable: general clinical schedule 3–5 years per applicable policy; MLC 10 years or litigation disposal/stricter state manual; PCPNDT Form F 2 years or pending legal proceeding. Retention policy must be counsel-reviewed for state/facility rules; legal hold overrides purge. This is not indefinite retention by default.
- Audit: append-only event includes actor/role, tenant/branch, action, object/version, purpose/reason, time, request/device, before/after hashes and correlation ID. DB role cannot update/delete; chain events with hash and periodically sign/export to WORM storage. Minimum security log retention policy is configurable to applicable Rules (one year where required), independent of clinical retention. Alert tamper attempts. Provide access/export/breach evidence workflows and clocked incident response; operational playbook targets CERT-In 6h coordination and DPDP notification timelines as applicable, with legal review before external report.
- Tenant isolation: PostgreSQL `FORCE RLS`, composite FKs, separate service role, object paths scoped by tenant and authorization before signed URL, tenant-scoped encryption/AAD, cache keys include tenant/branch, worker job includes signed internal scope. Negative cross-tenant tests required for every access path, search, export and background job.
- Backups encrypted, PITR enabled, restore tested; secrets manager, key rotation, least privilege, dependency/license/SBOM scanning, vulnerability response, India-region data residency policy, admin access review and incident drills. Do not label product DPDP-compliant, ISO certified or ABDM certified without evidence.

## 6. Failure modes and acceptance invariants

| Failure | Required behavior |
|---|---|
| Offline retry / duplicated registration | Device event + operation idempotency; TMP alias reconciles; duplicate candidates go to human merge; no duplicate canonical UHID. |
| Concurrent offline clinical edits | `409` and retain both drafts; server clinician resolves into new version; signed record remains immutable. |
| Expired/revoked device lease | Read/write denied; queued encrypted data retained for controlled recovery, never silently uploaded by a new user. |
| Pharmacy partial return | Enforce remaining returnable quantity; exact line-level net/tax reversal; original batch linkage; unopened accepted quantity restores stock, opened item quarantined; repeat key no-op. |
| Split cash/UPI/advance/TPA | Separate payment and payer allocations in paise; total allocations ≤ invoice due; UPI capture only verified webhook/manual reconciliation; claim disallowance moves liability per audited policy. |
| Emergency queue bypass | authorized clinician/nurse STAT transition, reason and urgency captured, ordered timestamp preserved; ordinary sequence is not deleted and waiting patients remain visible to staff. |
| Critical lab value | page/escalate treating clinician; read-back acknowledgement with value/time/recipient; configurable escalation timeout and fallback; no portal/WhatsApp publish before verifier and ack/bypass note. |
| Bed transfer/tariff/tax change | Close prior stay/open next in one transaction at exact UTC instant; snapshot tariff and effective tax; same IST day duplicate boundaries deduplicated; never rewrite prior invoice. |
| Clock, timezone, FY | server UTC timestamps; `Asia/Kolkata` for token date, expiry, FY and UI; monotonic event order by DB sequence/version rather than client clock. |
| Analyzer/payment/provider retry | unique inbox dedupe key; hash mismatch quarantined; monotonic state machine; outbox retries safe; manual replay audited. |
| Network/worker outage | clinical transaction commits with durable outbox; queued event resumes; no false sent/delivered status. |
| Data erasure request vs hold | verify requester and scope; stop optional processing; retain statutory record under legal basis/hold and pseudonymize unrelated profile fields; record decision. |

**Hard invariants:** no cross-tenant row access; no signed-record in-place mutation; no negative stock or payment allocation; no duplicate idempotent side effect; no unverified lab release; no unauthorized Schedule X/NDPS teleprescription; no external PHI plaintext; no silent sync conflict; no unsupported certification claim.

## 7. Verification and release gates

Required before production: unit and real PostgreSQL integration tests for migrations, RLS and constraints; negative tenant/branch authorization suite; Playwright flows including offline/lease expiry; load tests for queue/SSE and worker backlog; restore drill; KMS rotation exercise; FHIR validator against pinned NRCeS IG; ABDM Fidelius official vectors + sandbox; NHCX sandbox/payer acceptance; webhook signature/replay tests; DPDP consent/withdrawal/retention and breach tabletop; GST/credit note/Tally reconciliation; independent security review. Commands and exact results belong in the cycle handoff. No unrun gate is reported as passed.

