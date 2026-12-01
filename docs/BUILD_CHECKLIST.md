# Backend and Frontend Build Checklist

> Sprint 1-4 implementation follows the current execution request. Pharmacy batch/FEFO, in-house lab and TPA claims are included in this backend build.
> Verification update: 2026-12-01; real PostgreSQL migrations plus 114 automated tests passed. A 400-patient arrival simulation passed in eight 50-request waves. Docker image build, OpenAPI validation, staff refresh, retention holds, and financial refund/credit-note APIs remain unverified or incomplete. The frontend still needs specialist selection wired to the new API.

## [CODEX] Backend & DB Tasks

### Sprint 1 — Project foundation and tenancy

- [ ] S1.1 Create isolated backend project, pinned dependencies, TypeScript config, lint/test scripts, health endpoint and container build.
- [x] S1.2 Create PostgreSQL schema/migrations for organizations, branches, users, roles, permissions, patients, consent ledger, immutable audit, idempotency, and outbox/inbox events.
- [x] S1.3 Enforce tenant/branch composite foreign keys, `FORCE ROW LEVEL SECURITY`, transaction-scoped tenant context, and negative isolation tests.
- [ ] S1.4 Implement staff authentication, refresh/revocation, branch membership, RBAC guards and authorization audit.
- [x] S1.5 Add synthetic seed script for clinics, branches, users/doctors, patients, medicines and bills; make seed idempotent and non-production only.
- [x] S1.6 Add migration runner, database health check, CI-ready lint/unit/real-PostgreSQL integration commands.

### Sprint 2 — Reception, queues and OPD

- [x] S2.1 Add patient registration, duplicate candidate search, TMP-to-UHID allocation, appointments and idempotent check-in.
- [x] S2.2 Add queue state transitions, STAT/emergency bypass audit, branch daily token sequence and masked token-board WebSocket/SSE stream.
- [x] S2.3 Add OPD encounter, vitals, diagnoses, draft/sign e-prescription, verified-prescriber gate and append-only addenda.
- [x] S2.4 Add contract-level authorization, idempotency, optimistic concurrency and integration tests for reception/queue/OPD workflows.

### Sprint 3 — Pharmacy, lab and billing foundations

- [x] S3.1 Add pharmacy catalog, batches, FEFO dispensing, IPD ward indents/returns, stock ledger, Schedule H1 register and partial-return inspection/quarantine APIs.
- [x] S3.2 Add lab catalog/orders/samples/results, verifier sign-off, critical-value acknowledgement and TAT escalation outbox.
- [ ] S3.3 Add effective-dated GST rules, paise invoice ledger, split cash/UPI/advance/TPA allocation, NHCX settlement and TDS evidence, payment webhook inbox, credit notes and refunds.
- [x] S3.4 Add transaction/outbox workers for notifications, lab alerts and payment reconciliation; retries and dedupe are durable.
- [x] S3.5 Add integration tests for FEFO concurrency/returns, lab critical alerts, GST arithmetic, split settlement and webhook replay.

### Sprint 4 — Consent, integration ledger and release hardening

- [ ] S4.1 Add DPDP-purpose consent grant/withdraw ledger, guardian evidence references, retention holds and append-only access audit.
- [ ] S4.2 Add ABDM capability registry and local-capture adapter boundary; keep sandbox/production capabilities disabled without evidence.
- [ ] S4.3 Complete API contract and frontend-facing error/payload compatibility; add OpenAPI validation.
- [x] S4.4 Add migration/seed/lint/build/full automated integration test release gate; all seeded records synthetic.
- [x] S4.5 Run all migrations and full test suite against real PostgreSQL; fix failures before marking any task complete.

## [AGY] Frontend Tasks

### Sprint 1 — Project setup and tenant access

- [x] S1.F1 Add frontend environment configuration, API client, login/session handling and health/error states.
- [x] S1.F2 Add clinic/branch selection, user/role administration and accessible responsive shell.
- [x] S1.F3 Add developer seed-data login hints without embedding production credentials.

### Sprint 2 — Reception, queue and OPD

- [x] S2.F1 Build patient search/registration, duplicate review, appointment booking and idempotent check-in screens.
- [x] S2.F2 Build live masked token board and queue controls including audited STAT path.
- [x] S2.F3 Build doctor encounter, vitals, diagnosis and e-prescription draft/sign workflows.

### Sprint 3 — Pharmacy, lab and billing

- [x] S3.F1 Build pharmacy batch/FEFO/dispense/return screens.
- [x] S3.F2 Build lab orders, sample/result verification and critical acknowledgement screens.
- [x] S3.F3 Build invoice, GST breakdown, split tender, TPA balance and refund/credit-note screens.

### Sprint 4 — Consent and release readiness

- [x] S4.F1 Build consent notice/grant/withdraw and access history screens.
- [x] S4.F2 Display integration capability status (`LOCAL_CAPTURE`, `SANDBOX_VALIDATED`, `PRODUCTION_CERTIFIED`) accurately.
- [x] S4.F3 Run frontend end-to-end and responsive/accessibility checks against the API contract.
