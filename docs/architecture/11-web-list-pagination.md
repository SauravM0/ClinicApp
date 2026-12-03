# Web List Pagination

**Status:** Implemented in `src/`; verification recorded below.  
**Scope:** Authorized `src/` app only; follow-up to `E2E-BUG-01` in the QA handoff.

## Problem and approach

Backend list routes already accept `limit`/`offset` and expose `X-Total-Count` and `X-Next-Offset`. The web client currently reads only the default first 100 rows and drops those headers. This hides records from invoice, appointment, visit, lab, and audit screens. Patient search already calls `GET /patients?q=` and remains the way to locate a particular patient.

Approaches considered:

1. Fetch every page automatically at login: simple screens, but unbounded startup payload and slow large clinics.
2. Add server-side filters or cursor tokens: stronger for very high churn, but the existing bounded offset API already supports this MVP and would require broader changes.
3. **Selected:** retain the first 100 rows, show their count from headers, and load the next 100 on demand for paged lists. Preserve current arrays and de-duplicate by record ID when appending. This fits existing API and keeps startup work bounded.

## Behavior

- Use `limit=100` and the server-provided `X-Next-Offset`; never invent a next offset if the header is absent.
- Show `Showing N of T` for a collection when page metadata is available, and a role-independent `Load next 100 <records>` control while a next offset exists.
- Apply to invoices, appointments, visits, lab orders, audit entries, and patient result lists. For patients preserve the active search query across “load next” requests.
- A refresh after a mutation replaces page 1 and resets its offset; load-more appends unique IDs. Search changes reset patient paging.
- Keep server authorization, tenant/branch scope, and ordering authoritative. No local PHI caching and no database changes.

## Verification plan

- Mocked Playwright case starts with 100 invoices and `X-Next-Offset: 100`, loads a 101st invoice, checks count and request query.
- Unit/API/web builds and lint; real PostgreSQL integration remains a separate gate. Offset pagination can shift under concurrent inserts; refreshing the list resets the view. Replace with cursor pagination if production churn evidence warrants it.

## Observed verification (2026-12-03)

- **Passed:** unit suite (13 files, 51 tests); mocked Playwright `ipd-workflows.spec.ts` (1 passed); PostgreSQL integration (9 files, 74 tests); API/web builds; lint; license scan (292 packages, no GPL/AGPL).
- **Database routing:** Added `src/compose.integration.yaml` to replace the isolated `clinic-foundation` service port with `127.0.0.1:54330`; test process overrides `DATABASE_URL` and `DATABASE_ADMIN_URL` for that run. `clinicapp-postgres-1` retained its existing `54329` mapping and data volume.
- **Additional verified fixes:** PDF unit + integration assertions pass through Playwright Chromium; nurse permissions now match ward-indent clear and physical discharge handlers; NHCX claim mutation operation names are present in the audit permission map.
