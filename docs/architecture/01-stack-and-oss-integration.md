# Cycle 1 — Stack and OSS integration

Date: 2026-11-29. Status: DRAFT_PENDING_OSS_BLUEPRINT.
Input: Antigravity handoff through P-07. Its OSS Combination Blueprint is not yet present. This is the fallback comparison explicitly requested by the user; no final core/version/license decision or implementation is claimed.

## Decision to make
Choose the clinical source of truth before scaffolding. A FHIR-native core and a relational application exporting FHIR have different transaction, authorization and migration boundaries. Do not create two independently writable patient/appointment masters.

| Dimension | Medplum/FHIR-native TypeScript monorepo | FastAPI + Next.js + PostgreSQL with FHIR export |
|---|---|---|
| Clinical model | Patient, Appointment and other resources modeled through FHIR/core APIs | Relational clinical tables; explicit mapping into pinned FHIR profiles |
| Reuse | FHIR server, SDK and access-control capabilities | Framework/DB reuse; domain and FHIR integration largely ours |
| Languages | TypeScript across UI and integration/domain services | TypeScript UI and Python API |
| Tenant boundary | Map clinic tenancy to tested core project/access policy; branch rules remain explicit | tenant_id + FORCE RLS, composite FKs, branch/care authorization |
| Scheduling consistency | Prove core-supported booking/transaction semantics under concurrent requests | PostgreSQL exclusion constraints and locked transactions |
| Billing / pharmacy | Custom operational modules; avoid assuming FHIR resources enforce money/stock rules | Natural relational constraints and single-DB domain transactions |
| ABDM | Still needs NRCeS profile validation, consent exchange and NHA onboarding | Same obligations plus mapping/export pipeline |
| Operations | Core service plus its required backing services and our applications | API, web, PostgreSQL, Redis and workers |
| Main risk | Coupling to core behavior; distributed transaction boundary for custom modules | Building and maintaining interoperability and access controls ourselves |
| Best fit | Blueprint demonstrates useful maintained core features and acceptable extension boundaries | Blueprint favors minimal operations/custom Indian clinic workflows |

Working recommendation: evaluate Medplum first because reusable FHIR capabilities align with the new OSS-first objective. Choose it only if the blueprint identifies pinned artifacts, license obligations and a credible isolation/atomicity strategy. Otherwise prefer the relational option and explicit FHIR adapter. This is an engineering recommendation, not an approved selection.

The prior NestJS recommendation in 01-tech-stack-and-architecture.md remains historical context; this new OSS-first cycle reopens the core choice. Preserve previous security/domain invariants whichever stack wins.

## License evidence and adoption conditions
Sources checked on research date; moving branches are discovery evidence, not release provenance. Recheck exact tags/commits and container digests before adoption.

| Candidate | Observed upstream license | Required adoption evidence |
|---|---|---|
| Medplum repository | Apache-2.0 | Selected SDK/server release licenses, notices, transitive inventory and modification notices |
| FastAPI | MIT | Preserve copyright/license; inspect selected dependencies |
| Next.js | MIT | Preserve notice; inspect selected runtime/build dependency graph |
| PostgreSQL | PostgreSQL License | Retain required notices; record supported image digest |
| Redis | Version-dependent licensing | Select exact release/license option; verify distribution/network obligations and maintained security patches |

Primary sources: [Medplum LICENSE.txt](https://raw.githubusercontent.com/medplum/medplum/main/LICENSE.txt), [FastAPI LICENSE](https://raw.githubusercontent.com/fastapi/fastapi/master/LICENSE), [Next.js license](https://raw.githubusercontent.com/vercel/next.js/canary/license.md), [PostgreSQL license](https://www.postgresql.org/about/licence/).

Redis's official page distinguishes BSD-3-Clause for 7.2 and earlier, RSALv2/SSPLv1 for 7.4, and an AGPLv3 option alongside RSALv2/SSPLv1 for 8+. Do not label every Redis release permissively licensed or use an unreviewed latest image. Do not choose an unsupported old release solely for licensing convenience. [Redis license history](https://redis.io/legal/licenses/)

Project license is undecided; Apache-2.0 is a candidate for original code, not permission to relicense dependencies. Separate containers do not automatically settle licensing obligations. Maintain an artifact register with name/version/source/hash/license/NOTICE/modifications/distribution mode. Review SDKs, UI templates, fonts, terminology datasets and fixtures independently. No copied clinical datasets or third-party logos without provenance.

## Proposed monorepo layout (inside authorized paths)
```text
src/
  README.md                    # reproducible local run/test instructions
  compose.yaml                 # PostgreSQL, Redis, chosen core/API, web
  .env.example                 # placeholders only, no operational secrets
  package.json                 # frontend/TS workspace scripts if selected
  package-lock.json            # or selected package manager's single lockfile
  apps/
    web/                       # Next.js clinic UI
    api/                       # selected TS domain API or FastAPI service
    worker/                    # durable integration/document jobs
  packages/
    contracts/                 # schemas/OpenAPI-generated types
    fhir-adapter/              # pinned profile mappings and core SDK boundary
  db/
    migrations/                # our owned schema only, never mutate core internals
  licenses/                    # notices, provenance and dependency inventory
tests/
  unit/
  integration/
  fixtures/                    # synthetic tenants/patients/provider events
  results/                     # exact command/output/exit status per cycle
```

For FastAPI, Python manifest/lockfile belongs under src/apps/api; JS tooling stays under src. All Compose commands specify `-f src/compose.yaml` from workspace root. No root package manifest, root Docker config or changes to research/QA ownership. Exact layout may be refined once core is selected.

## Core ownership and failure boundaries
| Concern | FHIR-native route | Relational route |
|---|---|---|
| Patient source of truth | Core FHIR Patient; app stores only references/projections needed for operations | Tenant patient table; FHIR is a versioned export/projection |
| Authorization | Core project/access policy plus our branch/care checks; test every bypass path | API auth context plus runtime-role RLS and object permission checks |
| Audit | Require authoritative core history/audit; additional app events correlate by operation ID | Transactional append-only audit with domain write |
| External calls | Durable outbox and reconciled outcomes; never claim cross-service atomicity | DB outbox committed with domain mutation |
| App/core partial failure | Persist intent/outcome and recover by stable reference; specify authoritative audit source | Roll back local transaction; external delivery retries independently |
| Core upgrade | Public API compatibility tests; no private-table modifications | Migration/backfill plus mapping/profile compatibility tests |

Medplum self-hosting and project documentation provide the evaluation starting point. Neither reference by itself proves our tenant policy or booking invariants. [Self-hosting](https://www.medplum.com/docs/self-hosting), [projects](https://www.medplum.com/docs/access/projects)

## First vertical slice — build once blueprint arrives
| Capability | Minimum behavior | Proof |
|---|---|---|
| Clinic/branch | Authenticated membership scopes every request; no caller-selected tenant header trusted alone | Two tenants, two branches; cross-scope denial |
| Patient registration | Local identity supports optional ABHA field; store verification status separately | No ABHA required; unverified input never labeled verified |
| OPD appointment | Patient/doctor/branch consistency, valid time interval, idempotent create | Concurrent booking conflict; repeat key returns same appointment |
| Audit | Actor, scope, operation, target, timestamp and correlation; no raw PHI in routine logs | Domain effect has authoritative audit; ordinary role cannot alter evidence |
| Clinic UI | Create/select patient, book appointment, view authorized result | Browser or HTTP end-to-end test against persistent backend |

ABHA identifier syntax must come from the requested blueprint/current official specification; a plausible number is not gateway verification. FHIR R4 serialization alone is not ABDM/NRCeS conformance. Do not add compliant badges until profile validation and applicable sandbox acceptance evidence exist.

Carry forward P-07 product decisions: enrolled-device 8h lease/24h draft ceiling, UHID tenant prefix/year/sequence, branch/fiscal-year invoice format, explicit unavailable parent heights, care-gated cross-branch access, clinic-owned messaging/payment integrations and clinical discharge independent of billing closure. These are reported product decisions, not independent revalidation of its legal/tax assertions.

## Test/lint implementation plan
- TypeScript route: strict typecheck, ESLint, unit runner and real-service integration runner selected with core compatibility. Python route: Ruff, pytest unit/integration plus web lint/typecheck.
- Real PostgreSQL integration tests must run with the non-owner app identity; superuser-only tests do not prove tenant RLS. If using core APIs, run tenant-policy tests against the actual core service too.
- Cover cross-tenant and unauthorized-branch reads/writes; same-tenant FKs; optional ABHA/provenance; invalid times; concurrent doctor booking; idempotent retry; audit rollback/immutability.
- Compose healthchecks gate tests. Use dedicated test DB/project and synthetic credentials; destructive fixture reset must refuse non-test targets.
- Capture stdout/stderr, command, exit code and dependency/image versions. Run lint, unit and integration; repair failures before reporting green. Do not substitute in-memory tests for real-service integration evidence.

## Current evidence / next dependency
- Superpowers junction exists; collab=true persists in user config; sequential-thinking/context7 registrations verified enabled outside sandbox profile.
- No OSS Combination Blueprint yet; no core dependencies installed, no project scaffold built and no unit/integration tests run in this cycle.
- Antigravity must provide: selected core/SDK/release/license matrix; clinical source-of-truth and tenant strategy; exact initial ABHA/FHIR mapping with official examples.
- On receipt: resolve remaining choice, write focused implementation plan, scaffold under src, test the first slice, record exact outcomes, then return NEXT_TURN to ANTIGRAVITY.
