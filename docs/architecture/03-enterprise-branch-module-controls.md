# Enterprise Branch Module Controls

Status: implemented in source; PostgreSQL migration-backed verification is pending service availability.

## Intent

Allow a clinic administrator to activate or deactivate Lab, Pharmacy, and IPD per branch. The setting must work with the current active-branch session and PostgreSQL row-level security. Disabling a module blocks new operational writes while preserving read access to historical records.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| Tenant defaults plus per-branch overrides | Flexible but adds org-wide configuration whose authorization model is not implemented yet | Defer until tenant-owner identity and org admin role exist |
| Per-branch settings only | Fits the current branch-scoped session and RLS; no cross-branch management | Select for this slice |
| Frontend-only visibility | Fast, but direct API calls bypass the control | Reject; API writes enforce settings |

## Behavior

- Configurable keys: `LAB`, `PHARMACY`, `IPD`.
- Missing setting means enabled, preserving current deployments and historical fixtures.
- `GET /modules` returns effective settings to authenticated branch members.
- `POST /admin/modules/:key` requires `admin`, `Idempotency-Key`, and `expected_version` (`0` for an unset setting).
- Settings are scoped to `(tenant_id, branch_id)`, with RLS and composite foreign keys.
- Module mutation events are audited and idempotent. Version conflicts reject stale admin screens.
- Lab writes map to `LAB`; pharmacy writes map to `PHARMACY`; IPD and NHCX/TPA writes map to `IPD`.
- Replays of an already committed idempotent write remain readable after deactivation. New writes fail closed while disabled.
- Disabling IPD is rejected while admissions are active. Disabling Lab is rejected while orders are nonterminal. Disabling Pharmacy is rejected while returns await inspection.
- Reads, billing history, audit data, and existing clinical records remain available after a module is disabled.
- The UI hides disabled module tabs for branch members and presents versioned controls to branch admins.

## Non-goals and boundaries

- No tenant-wide tier billing, subscription enforcement, or cross-branch admin role is added.
- No data is deleted when a module is disabled.
- No claim is made that local NHCX artifacts are gateway-validated or certified.
- All fixtures and tests use synthetic data.

## Implementation plan

1. [x] Add Zod module keys, versioned input contract, operation-to-module mapping, and unit tests.
2. [x] Add migration `014-enterprise-branch-modules.sql`, RLS, grants, and safe active-work checks.
3. [x] Add scoped read/update API routes, optimistic locking, audit, idempotency, and server-side write gates.
4. [x] Add branch admin UI controls and hide disabled module tabs.
5. [x] Run unit, type, lint, build, mocked browser, and PostgreSQL integration checks; record the DB service blocker.

## Verification status

- Unit: 12 files, 46 tests passed.
- TypeScript no-emit, API build, lint, web build, license scan, and mocked Playwright module/IPD flow passed.
- PostgreSQL integration is not verified: setup exits before migrations with `ECONNREFUSED 127.0.0.1:54329`.
