# Cycle 1 Foundation Implementation Plan

> Execute inline using superpowers:executing-plans and test-driven-development. User explicitly authorized building/testing this cycle; no further design approval is pending.

**Goal:** Run a local Next.js/NestJS clinic application with authenticated tenant/branch access, patients, optional unverified ABHA, OPD appointments and immutable audit rows.
**Architecture:** PostgreSQL is authoritative. Medplum SDK/types supply a FHIR mapping boundary; no Medplum server or duplicated clinical master. Redis runs as an optional disposable infrastructure service.
**Spec:** User Cycle 1 first-slice request, O-01 handoff and 01-stack-and-oss-integration.md.

## Constraints / rulings
- All implementation/build files under src; tests/results under tests; preserve Antigravity-owned paths.
- No Git repository exists. Work directly in the user-requested shared workspace; no worktree/commit or root CI files created.
- User's initial vertical-slice scope takes priority over O-01's proposed full consultation/billing sprint. Those later modules remain explicitly unimplemented.
- Apache-2.0 original code; pinned Medplum packages; no GPL/AGPL npm dependency incorporation. Redis service license recorded separately with exact image provenance.
- Local synthetic-data prototype only; no verified ABHA, ABDM certification, real payments or production-ready identity claims.

## Review focus
- Forged tenant/branch headers must not change session scope (integration test).
- Missing scope and pooled connection reuse must not expose another tenant (real non-owner DB test).
- Overlapping appointments must fail atomically under concurrency (parallel HTTP test).
- Retry with changed payload must fail without duplicated audit/appointment (integration test).
- Phone/ABHA absence and unknown DOB must remain absent (unit and HTTP tests).

## Task 1 — Executable test harness and pure registration contract
Files: src/package.json, src/tsconfig.json, src/eslint.config.mjs, src/vitest.config.ts, src/packages/contracts/registration.ts; tests/unit/registration.test.ts.
- [ ] Write validation/FHIR tests first; run and capture RED.
- [ ] Implement strict patient payload and FHIR Patient mapping with Medplum types/SDK boundary.
- [ ] Run unit suite GREEN; retain output under tests/results.

## Task 2 — Database/auth/patient/appointment/audit slice
Files: src/compose.yaml, src/db/001-foundation.sql, src/scripts/setup.mjs, src/apps/api/{main,app,store}.ts; tests/integration/foundation.test.ts.
Interfaces: createApp() returns a Nest application; validated session establishes immutable tenant_id/branch_id/user_id; DB transaction owns context and audit.
- [ ] Write HTTP and real-PostgreSQL tests for login, membership scope, registration, appointments, idempotency, RLS and audit immutability; run RED before domain implementation.
- [ ] Implement migration/bootstrap, opaque hashed sessions, parameterized DB access and domain transactions.
- [ ] Exclusion constraints prevent doctor overlap; same-tenant/branch FKs constrain appointment references.
- [ ] Run entire unit+integration suite; fix failures, preserve exact output.

## Task 3 — Usable clinic UI and reproducible delivery
Files: src/apps/web/app/{layout,page}.tsx, src/apps/web/app/globals.css, src/Dockerfile, src/README.md, src/LICENSE, src/licenses/README.md, src/scripts/check-licenses.mjs.
- [ ] Add clinic login, patient create/list, appointment create/list and audit viewer against real API.
- [ ] Run lint, API typecheck/build, Next production build and dependency license check.
- [ ] Start local Compose services; verify API/web HTTP responses and UI flow where browser tooling is available.
- [ ] Fresh review; resolve important issues and rerun affected checks/full suite.
- [ ] Record exact results, boundaries and 3 research questions; set NEXT_TURN: ANTIGRAVITY and stop.
