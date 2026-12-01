# Clinic Backend API Contract

OpenAPI 3.1 is the HTTP contract. Canonical base URL is `http://localhost:4100/api/v1`; the backend also retains an unversioned compatibility alias for the existing client. JSON uses UUID IDs, RFC 3339 timestamps, IST calendar dates, and integer INR paise. POST mutations require `Idempotency-Key` unless marked as an ephemeral credential exchange. Staff and patient tokens are separate. Tenant and branch scope always comes from server-validated auth, never the request body.

## Authentication, errors and concurrency

- Staff: `POST /auth/login` with `{email,password,branchCode}` → `{token,expiresIn}`. Send `Authorization: Bearer <token>`. Session duration is 8 hours. `POST /auth/logout` revokes the current token. `GET /context` returns clinic, branch, branch code, role and user ID. Branch changes require new login against a permitted branch code.
- Every business POST/PUT requires `Idempotency-Key` of 1–100 ASCII letters/digits/underscore/hyphen. Exact replay returns the original resource; same key with changed request returns `409`. Draft writes require `expected_version`; stale versions return `409` and preserve the prior version.
- Staff roles currently used: `admin`, `reception`, `doctor`, `billing`, `nurse`, `lab_tech`, `pharmacist`. Signing/verification requires the assigned doctor with a registered credential. TPA, IPD, pharmacy and lab routes are permission-checked server-side.
- Success responses are the resource/array directly (no `data` wrapper); Nest POST routes return `201`. Errors are JSON `{statusCode,message,requestId}`; auth middleware may return `{message,requestId}`. Common status: 400 validation/idempotency header, 401 auth, 403 role/row security, 404 out-of-scope resource, 409 state/version/idempotency conflict, 422 clinical/business constraint, 429 rate limit, 500 unexpected failure.
- Patient names, phone, ABHA and clinical notes are sensitive. `abha_verified` is false until the separate verification workflow succeeds; capture does not imply ABHA or ABDM certification. Public lobby channels expose token number/station/coarse state only.

## HTTP routes

| Method / path | Request JSON | Response and behavior |
|---|---|---|
| `POST /auth/login` | `{email,password,branchCode}` | `{token,expiresIn}`; invalid identity/branch gets 401. |
| `POST /auth/logout` | none | `{loggedOut:true}`; bearer token required. |
| `POST /auth/refresh` | none | Rotates the active bearer token, invalidates its predecessor, and writes a session audit event; if the response is lost, authenticate again. |
| `GET /context` | none | `{clinic,branch,branch_code,role,user_id}`. |
| `GET /health` | none | `{status:"ok",mode:"local-synthetic-prototype"}`. |
| `GET /patients?q=` | none | Up to 100 patient summaries; query supports name/UHID/phone blind index. |
| `POST /patients` | `{name,dob?,phone?,abha?,temporary?,gender?,dob_precision?}` | Patient row plus `possible_duplicates[]`; `abha_verified:false`; repeatable by idempotency key. DOB precision is `EXACT`, `MONTH_YEAR`, or `ESTIMATED_YEAR`. |
| `GET /patients/{id}` | none | Authorized patient row with decrypted PII; tenant/branch policy enforced. |
| `GET /patients/{id}/fhir` | none | FHIR R4 Patient capture; no NRCeS conformance claim unless validated separately. |
| `GET /audit` | none | Latest 100 immutable audit events scoped to the authenticated tenant and branch. |
| `GET /specialties` | none | Active specialty catalog with stable code, display name and category. |
| `GET /doctors?specialty_code=` | none | Active doctors assigned to current branch; each includes branch-scoped specialties and `verification_status`. Optional code filters eligible booking doctors. `LOCAL_CAPTURE` is not credential verification. |
| `PUT /doctors/{id}/specialties` | `{specialties:[{code,is_primary}]}` | Admin-only branch assignment; exactly one primary when non-empty, duplicate/unknown codes rejected. Assignment is audited and reported as `LOCAL_CAPTURE`. |
| `GET /appointments` | none | Branch appointments, patient/doctor display fields for authorized staff. |
| `POST /appointments` | `{patientId,doctorId,specialtyCode?,startsAt,endsAt}` | Appointment; rejects overlap, invalid interval, and a specialty not assigned to the doctor at this branch. Omitted specialty snapshots the doctor's primary specialty when configured. |
| `GET /visits` | none | Current branch visit/queue rows; emergency, STAT, then routine priority, with token order preserved within each class. |
| `GET /visits/{id}` | none | Visit, document state and current draft (authorized staff only). |
| `POST /visits/check-in` | `{patient_id,assigned_doctor_id?,appointment_id?,triage_priority?:"ROUTINE"|"STAT"|"EMERGENCY",triage_reason?}` | Visit with IST service date, atomic token, initial state; STAT/emergency require a reason and append a bypass audit event. |
| `POST /visits/{id}/transitions` | `{expected_version,target_state}` where target is `WAITING_DOCTOR|IN_CONSULT|COMPLETED|NO_SHOW` | Updated versioned visit; assigned doctor is required for consult/completion transitions. |
| `POST /visits/{id}/reassign` | `{expected_version,doctor_id}` | Updated visit and assigned doctor; reception/admin only. |
| `PUT /visits/{id}/draft` | `{expected_version,complaints[],observations[],allergy_status,allergies[],assessment?,medications[],follow_up?,language}` | Draft clinical document/version. Allergy status `KNOWN` requires an allergy. |
| `POST /clinical-documents/{id}/sign` | `{expected_version,reviewed_content_hash}` | Locked signed version with clinician/credential and hash; signed content cannot be overwritten. |
| `POST /clinical-documents/{id}/addendum` | `{note,reason?}` | Append-only addendum to signed record. |
| `GET /clinical-documents/{id}/versions/{version}/download` | none | PDF attachment only for an authorized signed version. |
| `GET /billing/services` | none | Tenant service catalog with effective tax configuration. |
| `GET /invoices` | none | Current-branch invoices. |
| `POST /invoices` | `{visit_id,lines:[{code,quantity}]}` | Draft invoice; prices/tax are server-derived. |
| `POST /invoices/{id}/finalize` | `{expected_version}` | Final invoice with branch/FY sequence and frozen effective-dated tax snapshots. |
| `POST /payments/cash` | `{invoice_id,amount_paise}` | Captured cash tender/allocation; rejects overpayment. |
| `POST /payments/orders` | `{invoice_id}` | Provider/sandbox order; remains pending until signed webhook/reconciliation. |
| `POST /payments/webhook` | `{provider,provider_event_id,order_id,payment_id?,status,amount_paise}`; header `X-Payment-Signature` | `{accepted:true}`; HMAC, amount and replay checks precede mutation. |
| `GET /exports/tally?date=YYYY-MM-DD` | none | XML attachment; exported vouchers are balanced and replay-safe. |
| `GET /lab/catalog` | none | Configured test catalog. |
| `GET /lab/orders?patient_id=` | none | Latest branch lab orders and result metadata, optionally filtered by patient UUID. |
| `GET /lab/critical-alerts?patient_id=` | none | Open critical result alerts, optionally filtered by patient UUID. |
| `GET /lab/orders?patient_id=` | none | Branch lab orders. |
| `POST /lab/orders` | `{patient_id,visit_id,test_code}` | Ordered lab test with TAT target. |
| `POST /lab/orders/{id}/sample` | `{sample_barcode}` | Sample collected; barcode is unique. |
| `POST /lab/orders/{id}/process` | `{}` | Processing state transition. |
| `POST /lab/orders/{id}/result` | `{result_value?,result_text?,unit}` | Encrypted result draft; numeric or text result required. |
| `POST /lab/orders/{id}/verify` | `{}` | Doctor/pathologist verification; result locked. |
| `GET /lab/critical-alerts?patient_id=` | none | Unacknowledged critical results. |
| `POST /lab/critical-alerts/{id}/ack` | `{}` | Records assigned clinician read-back acknowledgement. |
| `GET /pharmacy/items` | none | Tenant medicine catalog. |
| `GET /pharmacy/batches?sku=` | none | Branch batch stock, expiry, quarantine and FEFO-relevant fields; optional SKU filter. |
| `GET /pharmacy/batches?sku=` | none | Current branch batch, expiry, quantity and quarantine state. |
| `POST /pharmacy/dispense` | `{patient_id,visit_id,patient_address,items:[{sku,quantity}]}` | Dispense and invoice line; server locks FEFO batch rows and blocks expired/insufficient stock. |
| `GET /pharmacy/returns` | none | Return requests. |
| `POST /pharmacy/returns` | `{patient_id,batch_id,quantity,reason}` | Pending inspection/credit record; quantity limited to eligible dispensed units. |
| `POST /pharmacy/returns/{id}/inspect` | `{decision:"APPROVED"|"REJECTED"}` | Inspection result; approved return reverses exact tax and routes opened stock to quarantine. |
| `GET /pharmacy/schedule-h1` | none | H1 dispense register for current branch. |
| `GET /ipd/wards`, `GET /ipd/beds`, `GET /ipd/admissions` | none | Current branch ward, bed and admission rows. |
| `GET /ipd/admissions/{id}/indents` | none | Admission ward-stock indents with batch allocations and partial-return quantities. |
| `POST /ipd/admissions/{id}/indents` | `{item_id? or sku?,quantity}` | Idempotently issues unexpired, non-quarantined stock by FEFO; records batch stock ledger entries. Exactly one of `item_id` or `sku` is required. |
| `POST /ipd/indents/{id}/return` | `{returned_qty,reason?}` | Pharmacist/admin approved partial return; stock and append-only return event update in one transaction. |
| `POST /ipd/indents/{id}/clear` | `{}` | Pharmacist/admin closes an issued or returned indent after documenting consumption/return. |
| `POST /ipd/admissions` | `{patient_id,doctor_id,bed_id,visit_id?,admission_reason,is_mlc?}` | Atomic admission/bed reservation. |
| `POST /ipd/admissions/{id}/transfer` | `{target_bed_id,expected_version,transferred_at?,reason?}` | Atomic old/new bed stay transfer; timestamp/tariff snapshot retained. |
| `GET /ipd/admissions/{id}/mar` | none | Medication administration record. |
| `POST /ipd/admissions/{id}/mar` | `{medication_name,dose,route,scheduled_at,notes?}` | Scheduled MAR entry. |
| `POST /ipd/mar/{id}/administer` | `{status:"GIVEN"|"HELD"|"REFUSED",administered_at?,notes?}` | Nurse-authored immutable administration decision. |
| `POST /ipd/admissions/{id}/clinical-discharge` | `{expected_version,discharge_summary:{final_diagnosis,hospital_course,discharge_advice,follow_up_date?}}` | Clinical discharge only; financial settlement is separate. |
| `POST /ipd/admissions/{id}/bill` | `{mode?:"PROVISIONAL"|"FINAL",ended_at?,extra_lines?:[{code,quantity}],packages?:[{code,quantity}]}` | IPD invoice; snapshots each stay tariff/tax/package allocation. |
| `POST /ipd/admissions/{id}/advance` | `{amount_paise,method:"CASH"|"UPI"|"CARD"}` | Patient advance; tracked in paise and eligible for allocation at invoice finalization. |
| `POST /ipd/admissions/{id}/claims` | `{insurer_name,policy_no,claim_use?:"preauthorization"|"claim",claimed_paise?,invoice_id?}` | NHCX claim ledger entry and FHIR Claim bundle; certification status remains separate. |
| `GET /ipd/claims` | none | Claim history and latest FHIR response/remittance payloads. |
| `POST /ipd/claims/{id}/adjudicate` | `{decision:"PREAUTH_APPROVED"|"QUERY"|"APPROVED"|"PARTIAL"|"REJECTED",approved_paise?,copay_paise?,disallowed_paise?,disposition?,query_text?}` | Append-only adjudication and ClaimResponse bundle. |
| `POST /ipd/claims/{id}/settle` | `{utr_no,tds_194j_paise?,net_settled_paise,settled_at?}` | PaymentNotice and UTR ledger; creates a TPA_CREDIT payment allocation and clears the approved gross amount, with withholding separately recorded. |
| `POST /ipd/doctor-payouts` | `{admission_id? or invoice_id?,doctor_id,base_fee_paise,withholding_code?}` | Append-only payout with effective TDS calculation. |
| `POST /ipd/admissions/{id}/complete-discharge` | `{expected_version,discharged_at?,notes?}` | Final discharge state after clinical discharge, all invoice balances are paid, and ward indents are cleared; closes bed stay and moves bed to `CLEANING`. |
| `POST /ipd/beds/{id}/clean` | `{target_status?:"AVAILABLE"|"MAINTENANCE",expected_version?}` | Bed housekeeping transition. |
| `POST /patient/auth/otp/request` | `{phone,uhid}` | OTP challenge; test-only OTP disclosure is disabled outside test. |
| `POST /patient/auth/otp/verify` | `{challenge_id,otp}` | Separate patient bearer context. |
| `POST /patient/auth/logout` | none | Revokes patient context. |
| `GET /patient/profiles` | none | Authenticated patient/dependent profiles permitted by guardian evidence. |
| `POST /patient/context` | `{patient_id}` | Switches only to an authorized dependent. |
| `POST /patient/abha/verify` | `{abha_number}` | Verification status only after configured provider confirmation. |
| `POST /patient/abdm/bundles` | `{visit_id,consent_artefact_id,requesterPublicKey?,requesterNonce?}` | Consent-gated FHIR bundle; HIP encryption returns encrypted payload when negotiated. |
| `POST /patient-consents` | `{patient_id,purpose:"ABDM_M2"|"RX_DELIVERY"|"APPOINTMENT_REMINDER",channel:"ABDM"|"WHATSAPP",language:"en"|"hi"|"mr",active,consent_artefact_id?}` | Append-only purpose-specific consent event. |
| `POST /patient-guardian-links` | `{guardian_patient_id,dependent_patient_id,relation,vpc_verified}` | Audited guardian link; `vpc_verified` requires evidence, it is not a self-asserted identity check. |
| `POST /outbox/whatsapp` | `{patient_id,purpose,template,language,payload}` | Durable outbox event; worker rechecks consent at send time. |
| `POST /queue/stream-ticket` | none | Ephemeral `{ticket,expires_at}` for one-use WebSocket auth; ticket expires in 60 seconds. |

## WebSocket `/api/v1/ws/queue`

Connect with browser WebSocket and send the ticket in the first text frame: `{"type":"auth","ticket":"<one-use-ticket>"}`. Do not put credentials in the URL. Auth consumes the ticket in PostgreSQL and rechecks active user, session, branch membership and role. Initial frame: `{"type":"snapshot","tokens":[{"token_number":"12","station":"WAITING_DOCTOR","coarse_state":"WAITING"}]}`. Incremental frames use `queue.token.updated` or `queue.token.removed`; Server closes unauthenticated sockets after 5 seconds, oversized/malformed frames, expired/reused tickets or revoked sessions. Allowed origins are `http://localhost:3100` and `http://127.0.0.1:3100` by default. Payload allowlist excludes name, initials, UHID, phone, ABHA, complaint, diagnosis and patient ID.

## OpenAPI 3.1 contract excerpt

The route table above defines all shipped request fields and state rules; this machine-readable surface covers the principal frontend workflows. The implementation must keep this document and its controller/Zod schemas in sync.

```yaml
openapi: 3.1.0
info:
  title: Clinic Backend API
  version: 1.0.0
servers:
  - url: http://localhost:4100/api/v1
security:
  - StaffBearer: []
paths:
  /auth/login:
    post:
      security: []
      operationId: staffLogin
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/LoginInput'}}}}
      responses: {'201': {description: Authenticated staff session, content: {application/json: {schema: {$ref: '#/components/schemas/Session'}}}}, '401': {$ref: '#/components/responses/Error'}}
  /context:
    get:
      operationId: getStaffContext
      responses: {'200': {description: Current authorized branch context}, '401': {$ref: '#/components/responses/Error'}}
  /auth/refresh:
    post:
      operationId: rotateStaffSession
      responses: {'201': {description: Fresh bearer token; the submitted token is invalidated}, '401': {$ref: '#/components/responses/Error'}}
  /patients:
    get:
      operationId: searchPatients
      parameters: [{name: q, in: query, schema: {type: string, maxLength: 80}}]
      responses: {'200': {description: Patient summaries}}
    post:
      operationId: registerPatient
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/PatientInput'}}}}
      responses: {'201': {description: Created patient and duplicate candidates}, '400': {$ref: '#/components/responses/Error'}}
  /appointments:
    get:
      operationId: listAppointments
      responses: {'200': {description: Branch-scoped appointments}}
    post:
      operationId: bookAppointment
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/AppointmentInput'}}}}
      responses: {'201': {description: Appointment}, '409': {$ref: '#/components/responses/Error'}}
  /specialties:
    get:
      operationId: listClinicalSpecialties
      responses: {'200': {description: Active local specialty catalog}}
  /doctors:
    get:
      operationId: listDoctorsForBooking
      parameters: [{name: specialty_code, in: query, schema: {type: string, pattern: '^[A-Z][A-Z0-9_]{1,47}$'}}]
      responses: {'200': {description: Branch doctors with assigned specialties; optional specialty filter}}
  /doctors/{id}/specialties:
    put:
      operationId: replaceDoctorSpecialties
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}, {$ref: '#/components/parameters/ResourceId'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/DoctorSpecialtyAssignment'}}}}
      responses: {'200': {description: Audited branch assignment with LOCAL_CAPTURE provenance}, '403': {$ref: '#/components/responses/Error'}, '422': {$ref: '#/components/responses/Error'}}
  /visits/check-in:
    post:
      operationId: checkInVisit
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/CheckInInput'}}}}
      responses: {'201': {description: Visit with allocated queue token}}
  /visits/{id}/draft:
    put:
      operationId: saveConsultationDraft
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}, {$ref: '#/components/parameters/ResourceId'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/DraftInput'}}}}
      responses: {'200': {description: Versioned draft}, '409': {$ref: '#/components/responses/Error'}}
  /clinical-documents/{id}/sign:
    post:
      operationId: signPrescription
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}, {$ref: '#/components/parameters/ResourceId'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/SignInput'}}}}
      responses: {'201': {description: Immutable signed document}, '403': {$ref: '#/components/responses/Error'}}
  /pharmacy/dispense:
    post:
      operationId: dispenseByFefo
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/DispenseInput'}}}}
      responses: {'201': {description: Dispense and stock ledger result}, '422': {$ref: '#/components/responses/Error'}}
  /lab/orders:
    post:
      operationId: createLabOrder
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/LabOrderInput'}}}}
      responses: {'201': {description: Ordered diagnostic test}}
  /invoices:
    post:
      operationId: createInvoice
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/InvoiceInput'}}}}
      responses: {'201': {description: Draft invoice with server-derived GST}}
  /payments/cash:
    post:
      operationId: recordCashPayment
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/CashPaymentInput'}}}}
      responses: {'201': {description: Captured payment allocation}, '409': {$ref: '#/components/responses/Error'}}
  /ipd/admissions/{id}/claims:
    post:
      operationId: submitTpaClaim
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}, {$ref: '#/components/parameters/ResourceId'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/TpaSubmitInput'}}}}
      responses: {'201': {description: NHCX claim ledger + FHIR bundle}}
  /patient-consents:
    post:
      operationId: recordPatientConsent
      parameters: [{$ref: '#/components/parameters/IdempotencyKey'}]
      requestBody: {required: true, content: {application/json: {schema: {$ref: '#/components/schemas/ConsentInput'}}}}
      responses: {'201': {description: Append-only consent event}}
  /queue/stream-ticket:
    post:
      operationId: issueQueueBoardTicket
      responses: {'201': {description: Single-use WebSocket ticket}}
components:
  securitySchemes:
    StaffBearer: {type: http, scheme: bearer}
  parameters:
    IdempotencyKey: {name: Idempotency-Key, in: header, required: true, schema: {type: string, minLength: 1, maxLength: 100}}
    ResourceId: {name: id, in: path, required: true, schema: {type: string, format: uuid}}
  responses:
    Error: {description: Request error, content: {application/json: {schema: {type: object, required: [message, requestId], properties: {statusCode: {type: integer}, message: {type: string}, requestId: {type: string, format: uuid}}}}}}
  schemas:
    LoginInput: {type: object, additionalProperties: false, required: [email, password, branchCode], properties: {email: {type: string, format: email}, password: {type: string}, branchCode: {type: string}}}
    Session: {type: object, required: [token, expiresIn], properties: {token: {type: string}, expiresIn: {type: integer}}}
    PatientInput: {type: object, additionalProperties: false, required: [name], properties: {name: {type: string, minLength: 1, maxLength: 160}, dob: {type: string, format: date}, phone: {type: string}, abha: {type: string, pattern: '^[0-9]{14}$'}, temporary: {type: boolean}, gender: {type: string, enum: [male, female, other, unknown]}, dob_precision: {type: string, enum: [EXACT, MONTH_YEAR, ESTIMATED_YEAR]}}}
    AppointmentInput: {type: object, additionalProperties: false, required: [patientId, doctorId, startsAt, endsAt], properties: {patientId: {type: string, format: uuid}, doctorId: {type: string, format: uuid}, specialtyCode: {type: string, pattern: '^[A-Z][A-Z0-9_]{1,47}$'}, startsAt: {type: string, format: date-time}, endsAt: {type: string, format: date-time}}}
    DoctorSpecialtyAssignment: {type: object, additionalProperties: false, required: [specialties], properties: {specialties: {type: array, maxItems: 20, items: {type: object, additionalProperties: false, required: [code, is_primary], properties: {code: {type: string, pattern: '^[A-Z][A-Z0-9_]{1,47}$'}, is_primary: {type: boolean}}}, description: Empty clears assignments; otherwise one item must be primary and codes must be unique.}}}
    CheckInInput: {type: object, additionalProperties: false, required: [patient_id], properties: {patient_id: {type: string, format: uuid}, assigned_doctor_id: {type: string, format: uuid}, appointment_id: {type: string, format: uuid}, triage_priority: {type: string, default: ROUTINE, enum: [ROUTINE, STAT, EMERGENCY]}, triage_reason: {type: string, maxLength: 500, description: Required for STAT or EMERGENCY.}}}
    DraftInput: {type: object, required: [expected_version, allergy_status], properties: {expected_version: {type: integer, minimum: 0}, complaints: {type: array, items: {type: object}}, observations: {type: array, items: {type: object}}, allergy_status: {type: string, enum: [UNKNOWN, NONE_REPORTED, KNOWN]}, allergies: {type: array, items: {type: object}}, assessment: {type: string}, medications: {type: array, items: {type: object}}, follow_up: {type: object}, language: {type: string, enum: [en, hi, mr]}}}
    SignInput: {type: object, additionalProperties: false, required: [expected_version, reviewed_content_hash], properties: {expected_version: {type: integer, minimum: 1}, reviewed_content_hash: {type: string, pattern: '^[a-f0-9]{64}$'}}}
    DispenseInput: {type: object, additionalProperties: false, required: [patient_id, visit_id, patient_address, items], properties: {patient_id: {type: string, format: uuid}, visit_id: {type: string, format: uuid}, patient_address: {type: string}, items: {type: array, items: {type: object, required: [sku, quantity], properties: {sku: {type: string}, quantity: {type: integer, minimum: 1}}}}}}
    LabOrderInput: {type: object, additionalProperties: false, required: [patient_id, visit_id, test_code], properties: {patient_id: {type: string, format: uuid}, visit_id: {type: string, format: uuid}, test_code: {type: string}}}
    InvoiceInput: {type: object, additionalProperties: false, required: [visit_id, lines], properties: {visit_id: {type: string, format: uuid}, lines: {type: array, items: {type: object, required: [code, quantity], properties: {code: {type: string}, quantity: {type: integer, minimum: 1}}}}}}
    CashPaymentInput: {type: object, additionalProperties: false, required: [invoice_id, amount_paise], properties: {invoice_id: {type: string, format: uuid}, amount_paise: {type: integer, minimum: 1}}}
    TpaSubmitInput: {type: object, additionalProperties: false, required: [insurer_name, policy_no], properties: {insurer_name: {type: string}, policy_no: {type: string}, claim_use: {type: string, enum: [preauthorization, claim]}, claimed_paise: {type: integer, minimum: 1}, invoice_id: {type: string, format: uuid}}}
    ConsentInput: {type: object, additionalProperties: false, required: [patient_id, purpose, channel, language, active], properties: {patient_id: {type: string, format: uuid}, purpose: {type: string, enum: [ABDM_M2, RX_DELIVERY, APPOINTMENT_REMINDER]}, channel: {type: string, enum: [ABDM, WHATSAPP]}, language: {type: string, enum: [en, hi, mr]}, active: {type: boolean}, consent_artefact_id: {type: string}}}
```
