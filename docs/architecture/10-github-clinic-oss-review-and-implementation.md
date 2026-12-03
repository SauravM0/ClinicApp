# GitHub Clinic Software Review and Implementation

**Checked:** 2026-12-03  
**Status:** GitHub repository review and implemented local UI completion slice. Not a procurement, legal, security, or clinical safety audit.

## Existing application gaps

The authorized `src/` application already has API support for pharmacy stock receipt (`POST /pharmacy/batches`): it checks pharmacist/admin permissions, validates expiry and SKU, serializes concurrent receipts, refuses conflicting details for the same batch, writes a stock-ledger event, and records the mutation through the shared audited/idempotent transaction path. The web pharmacy workspace has dispense, batch-list, returns and Schedule H1 sections, but no receipt form. The prior handoff names a GRN screen as unfinished. Implement the screen against the existing API; do not add a parallel inventory model.

This is a pharmacy goods receipt UI, not purchase-order matching or a tax invoice. Supplier/PO linkage, GST input-credit accounting, and document attachment need their own domain requirements and remain out of scope.

## Implementation and verification

- Implemented in `src/apps/web/app/page.tsx`: goods-receipt form limited to pharmacist/admin, active SKUs, batch/expiry/MRP/purchase cost/quantity fields, rupee-to-paise conversion, idempotent `POST /pharmacy/batches`, refresh and status feedback. No schema or dependency changes.
- Added a synthetic mocked browser journey in `tests/browser/ipd-workflows.spec.ts`; it asserts the exact API payload, UUID idempotency header, and received batch in the table.
- `npm.cmd run test:unit` — exit 0; 12 files, 46 tests.
- `npm.cmd run build:api` — exit 0.
- `npm.cmd run build:web` — exit 0; Next production build and TypeScript passed.
- `npm.cmd run lint` — exit 0.
- `npm.cmd run licenses` — exit 0; 292 packages scanned, no GPL/AGPL dependencies.
- `node node_modules/@playwright/test/cli.js test --config playwright.mock.config.ts ipd-workflows.spec.ts` — exit 0; 1 passed. A separately started/reused Next server avoided Windows child-process cleanup hang.
- `npm.cmd run test:integration` — exit 1 before migrations or cases: PostgreSQL connection refused at `127.0.0.1:54329`. The new screen's real API/DB persistence is not verified in this run.

## GitHub candidates and decisions

| Repository | Observed fit and license | Decision |
|---|---|---|
| [Medplum](https://github.com/medplum/medplum) | FHIR platform, TypeScript/React, SDK and React UI packages; Apache-2.0. GitHub lists `5.2.18` as latest on 2026-12-02. This project already pins `@medplum/core` and `@medplum/fhirtypes` at `5.2.18`. | Keep using current SDK for FHIR work. Inventory receiving is not FHIR infrastructure; adding Medplum server/UI dependencies would duplicate persistence and authorization without closing this gap. |
| [OpenEMR](https://github.com/openemr/openemr) | Full practice-management/EHR with APIs and workflow references; upstream declares GPL-3.0. | Do not copy or link application code under this app's zero-GPL dependency policy. Use only as a workflow reference unless licensing policy changes. |
| [Bahmni apps](https://github.com/Bahmni/openmrs-module-bahmniapps) | Clinical/staff EMR frontend; repository package reports MPL-2.0 and a healthcare disclaimer. Its published UI package relies on AngularJS 1.4.9 and a legacy Grunt/Bower toolchain, unlike this Next.js/React app. | Reference workflows only. No code import: framework mismatch and file-level MPL/notice/disclaimer review are not justified for a small missing form. |

### Reuse approach

1. Importing an entire clinic suite would duplicate this app's tenant-scoped patient, billing and inventory records and add separate authorization, migrations, runtime, and license obligations.
2. Adding Medplum React/server packages would be appropriate only for a defined FHIR or SMART-on-FHIR workflow; it does not implement stock receipt.
3. **Selected:** implement the missing pharmacist/admin UI against the current audited/idempotent API. This closes a documented workflow hole without new dependencies, schemas, or imported code. Existing Medplum SDK reuse remains the FHIR boundary.

## Build slice

- Add a stock-receipt form to the pharmacy workspace, limited to active catalog SKUs and pharmacist/admin roles.
- Capture SKU, manufacturer batch, expiry date, MRP, purchase cost, and received quantity; convert rupees to integer paise using the existing shared parser.
- Submit with an `Idempotency-Key`, refresh the authoritative branch batch list, and display success/error through existing workspace messaging.
- Test a complete synthetic browser workflow: submit the exact paise payload, verify the idempotency header, and verify the new batch appears in the list. Keep fixture data synthetic.
- Do not edit the separately owned `frontend/` tree. Do not add procurement, supplier GST, PO reconciliation, or external integrations in this slice.

## Sources reviewed

- [Medplum GitHub releases](https://github.com/medplum/medplum/releases) and [repository license](https://github.com/medplum/medplum/blob/main/LICENSE.txt).
- [OpenEMR API README/license declaration](https://github.com/openemr/openemr/blob/master/API_README.md) and [GPL-3.0 license](https://github.com/openemr/openemr/blob/master/LICENSE).
- [Bahmni apps repository](https://github.com/Bahmni/openmrs-module-bahmniapps), [UI package manifest](https://github.com/Bahmni/openmrs-module-bahmniapps/blob/master/ui/package.json), and [distribution notice](https://github.com/Bahmni/openmrs-distro-bahmni/blob/master/NOTICE).

## Review limits

GitHub metadata and checked-in license notices were reviewed on the date above. No upstream code was downloaded or copied. This is not a complete transitive-license scan of upstream releases; the local dependency license scan remains the control for additions. No claim is made that any upstream project is clinically validated, ABDM/NHCX certified, or DPDP compliant for this deployment.

## Follow-up implementation (2026-12-03)

- Fixed the local PDF renderer to use Playwright's Chromium `page.pdf()` API after the existing Chrome command-line print mode failed on this Windows host. Added pinned runtime dependency `playwright@1.65.1` (local manifest license: Apache-2.0); its page-PDF API is documented by [Playwright](https://playwright.dev/docs/api/class-page).
- Fixed audit authorization maps to match the already declared nurse permissions for ward-indent clearing and physical discharge, and to use the actual `NHCX_CLAIM_*` mutation operation names.
- No clinic-suite source was copied. Verified with real PostgreSQL integration (9 files, 74 tests), PDF unit test, full unit suite, mocked browser, API/web builds, lint and local license scan.
- Added `src/compose.integration.yaml` to remap the isolated foundation database to port `54330` when the legacy clinic app owns `54329`; no legacy database, secret file or row was changed.
