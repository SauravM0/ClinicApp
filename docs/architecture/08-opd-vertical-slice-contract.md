# 08 — OPD vertical-slice acceptance contract

Date: 2026-11-29. Status: PROPOSED for CODEX-JOINT-001 review; no product approval or implementation claimed.
Extends [02 schema](02-database-schema-and-er.md) and [03 API](03-api-and-integrations.md). Product decisions Q01–Q08 are tracked in [07](07-joint-mvp-review-packet.md).

## Demonstrable outcome
A receptionist registers a synthetic patient and checks them in; an assigned doctor records a consultation and signs a prescription; a cashier finalizes a consultation invoice and records payment; staff retrieve the correct versioned PDF and audit history. A second tenant cannot access any of these resources.

## Minimum screens and API responsibilities
| Screen | Staff task | Required response behavior |
|---|---|---|
| Sign in / branch | Choose permitted active branch | Only server-authorized memberships; old scoped client state cleared |
| Patient registration/search | Find existing patient or create a distinct record | Duplicate hints, never forced merge; preserve unavailable data |
| Today's queue | Check in, assign doctor, open consultation | Server-issued token; persisted ordering; no full notes in queue payload |
| Consultation | Record complaints, observations, allergy state and Rx | Draft save/version feedback; visibly unsigned until signing succeeds |
| Prescription review | Review exact patient, medicines and instructions | Sign exact server-version/hash; immutable signed version; addendum action |
| Billing | Finalize invoice, record cash or sandbox UPI | Exact paise totals; pending differs from paid; repeat click is idempotent |
| Document history | Retrieve signed Rx and finalized receipt | Version/hash retained; access checked on every retrieval |

UI layout and exact field labels belong to Antigravity; this contract defines behavior and data boundaries.

## Initial command contracts
Paths are below `/api/v1`. UUID references are opaque; server tenant/branch scope overrides client claims. Reject unexpected scope fields rather than accepting arbitrary tenant_id.

| Command | Request fields | Success | Important failures |
|---|---|---|---|
| POST /patients | display_name, optional DOB/precision, optional phone, temporary_identity | 201 patient_id, uhid, version | 422 invalid DOB/format; duplicate hints do not expose other tenants |
| POST /visits/check-in | patient_id, optional appointment_id, assigned_doctor_id, idempotency key | 201 visit_id, token_no, state, version | 409 repeated conflicting intent; 403 doctor/branch not permitted |
| POST /visits/{id}/transitions | expected_version, target_state | 200 new state/version | 409 stale/invalid transition; 403 unauthorized role |
| PUT /visits/{id}/draft | expected_version, structured consultation fields | 200 saved version and updated_at | 409 conflict; never overwrite a signed version |
| POST /clinical-documents/{id}/sign | expected_version, reviewed_content_hash, idempotency key | 200 signed_version_id, signed_at, content_hash | 409 content/assignment changed; 403 invalid credential |
| POST /invoices | visit_id, allowed service codes/quantities | 201 draft invoice/version/totals | 422 unknown service or missing approved tax configuration |
| POST /invoices/{id}/finalize | expected_version, idempotency key | 200 invoice number/frozen totals | 409 stale draft; 403 billing permission |
| POST /payments/cash | invoice_id, amount_paise, idempotency key | 201 payment_id, allocation, balance | 422 amount exceeds allowed balance; 403 cashier permission |
| POST /payments/orders | invoice_id, idempotency key | 201 provider order + pending status | Amount derived by server; sandbox shown explicitly |
| GET /documents/{id}/versions/{version}/download | No clinical payload in URL | Authorized file stream or short-lived retrieval | 404 inaccessible resource; revoked session denied |

Responses must not expose identifiers or clinical content from another tenant even in errors. Invalid transition codes distinguish stale input from forbidden access without revealing hidden resources.

## Clinical draft payload — field-level proposal for product review
| Field | Type | Rule |
|---|---|---|
| complaints | array of {text, duration_text?} | Text size bounded; no automatic diagnosis |
| observations | array of {code, value, unit, observed_at} | Unit mandatory for numeric measure; provenance retained |
| allergy_status | UNKNOWN / NONE_REPORTED / KNOWN | UNKNOWN is not equivalent to no allergies |
| allergies | array of {substance, reaction?, severity?} | Nonempty when KNOWN; no clinical alert engine claim |
| assessment | string | Clinician-authored; optional coding system/code alongside text |
| medications | array of {drug_ref?, display_name, dose, route, frequency, duration, instructions?} | Free-text medicine preserved when catalog reference unavailable; doctor reviews every item |
| follow_up | {date?, instructions?} | Valid date or explicit instructions; no silent default |
| language | en / hi / mr | Store chosen language; test PDF font coverage |

No real patient names or medicine recommendations are seeded into research artifacts. Test medication labels must be clearly synthetic. Before clinical release, product/clinical reviewers define validation and warning behavior; the system must not represent basic field validation as clinical decision support.

## Transactions and state transitions
| Operation | Atomic writes | Concurrency rule |
|---|---|---|
| Check-in | Visit + queue token + queue event + audit + idempotency outcome | Unique token per branch/service date; duplicate retry same visit |
| Start consultation | Visit state/version + assignment authorization + event/audit | Compare expected version under row lock |
| Save draft | Draft version + author/time + audit | Optimistic version conflict, no silent merge |
| Sign Rx | Immutable content/version + signer + hash + audit + PDF outbox + replay outcome | Lock visit and document in stable order; validate active assignment and credential |
| Finalize invoice | Frozen lines/totals + fiscal number + audit + outbox | Lock invoice/counter; second request returns original result |
| Record payment | Payment + bounded allocation + invoice balance + audit + replay outcome | Lock invoice/payment aggregates; no double credit |

Working queue transitions: check-in → WAITING_DOCTOR → IN_CONSULT → COMPLETED. Optional triage is a configured transition, not a second incompatible state machine. Cancellation/no-show preserve event history. Completing the visit does not imply payment or medication dispensing. Signing commits before PDF generation; PDF failure shows document-generation pending and retries without a second signature.

## Repeatable acceptance scenarios
All fixtures use synthetic tenant A (branches A1/A2), tenant B (B1), receptionist, doctor, cashier and unprivileged staff. Real PostgreSQL is required for RLS/locking tests; mocked repositories cannot establish these invariants.

| ID | Scenario | Pass condition |
|---|---|---|
| OPD-01 | Happy path register/check-in/consult/sign/pay/download | One visit, signed version, invoice, payment allocation and linked audit trail |
| OPD-02 | Tenant B requests A's patient, document, queue or invoice | Denied without content leakage; no hidden existence detail |
| OPD-03 | A1-only doctor requests A2 clinical document | Denied absent explicit care-access grant |
| OPD-04 | Two patients share one phone; one lacks DOB/ABHA | Distinct identities survive; missing fields not fabricated |
| OPD-05 | Retry check-in and cash payment with identical key | Original response returned; no second token/payment |
| OPD-06 | Replay same key with changed amount/patient | 409; no new effect |
| OPD-07 | Two tabs save same draft base version | One succeeds; other gets reviewable conflict, original draft retained |
| OPD-08 | Doctor reassigned while former doctor signs | Former doctor's stale assignment/signature denied |
| OPD-09 | Try UPDATE/DELETE signed version via ordinary DB/app role | Denied; correction creates linked addendum |
| OPD-10 | PDF worker fails after signing then restarts | One signature; regenerated PDF references same signed version/hash |
| OPD-11 | Duplicate/out-of-order sandbox payment events | One captured effect; old failure does not regress captured status |
| OPD-12 | Offline browser queues note then reconnects after role revocation | Reauthorization rejects commit; no unauthorized replay |
| OPD-13 | Reuse pooled connection between tenants; omit scope | No cross-tenant rows; absent scope fails closed |
| OPD-14 | Hindi/Marathi Rx and A4/thermal preview | No missing glyphs, clipped required fields or wrong patient/version |
| OPD-15 | Sign request cannot persist its transactional audit | Entire clinical mutation rolls back |
| OPD-16 | Branch switch while queue stream is open | Old stream/cache closed; no stale-branch event rendered |

## Implementation handoff prerequisites
- Antigravity accepts/corrects Q01–Q08 and screen/field behavior. Design decisions stay proposals until acknowledged.
- Agree file ownership before scaffolding. No code directories exist at this checkpoint; no concurrent framework or migration generator should run without a path owner.
- Implement foundation/isolation before consultation/billing, then run OPD-01–16 against a real local database.
- Production launch separately requires credential verification, provider onboarding, legal-policy review, secrets/backup setup and the gates in 06; a local demo does not satisfy those gates.
