# Clinic Product Landscape & OSS Reuse

**Research checked:** 2026-12-02  
**Status:** Observed product capabilities and an engineering recommendation; not a certification or procurement audit.

## Product patterns worth matching

| Product | Publicly described workflow/features | Product lesson for this platform |
|---|---|---|
| [Practo Ray](https://www.practo.com/providers/clinics/ray) | Calendar and queue; patient charts; billing; appointment reminders; digital record sharing; follow-up communication; reports. Its help pages group inventory, activities, and expenses in back-office operations. | Keep front-desk queue, chart, bill, and follow-up one visit flow; separate admin inventory/accounts without making staff hunt through unrelated screens. |
| [Eka Care EMR](https://www.eka.care/s/for-doctors/9-12-24-doctor-campaign) | Clinic/patient record management and diagnostics are presented as one doctor workflow. [Eka's product demo](https://www.youtube.com/watch?v=01YJruegpTY) describes speech capture, patient-history summaries, multilingual prescriptions, and access to reports/vitals. | Add clinician time-savers as optional drafts: voice-to-note, chart summary, and language-aware Rx. Require clinician review/signature; do not make AI output authoritative. |
| [HealthPlix](https://www.healthplix.com/) | EMR and practice tools for doctors; the vendor describes prescriptions in several Indian languages and online consultation/appointment workflows. | Prescription speed and clear follow-up matter as much as broad hospital feature count. Preserve local language text and structured medication data separately. |

The public product pages describe vendor capabilities, not independent usability or clinical-outcome evidence. Pricing/features can differ by plan and change; confirm before procurement comparisons.

## Open-source candidates and adoption decision

| Project | Current evidence | Use here |
|---|---|---|
| [Medplum](https://github.com/medplum/medplum) | Upstream latest release observed: `v5.2.18` (2026-11-20); repository is Apache-2.0. FHIR R4 server/SDK, React components, terminology, project access policies, audit, and WebSocket/webhook subscriptions. | **Continue using the already pinned `@medplum/core` and `@medplum/fhirtypes` 5.2.18** for FHIR resource construction/display. Keep the clinic's PostgreSQL patient, appointment, billing, stock, and admission tables authoritative. Do not add a second writable patient master or deploy the full Medplum server without a tenancy/atomicity spike. |
| [OpenMRS Core](https://github.com/openmrs/openmrs-core) | Current release page observed `2.7.6`; Java platform with a broad modular clinical record model. Core and included components carry separate license notices, including MPL-2.0 healthcare disclaimer components. | Study workflow/module patterns only. Java and module model do not fit the existing TypeScript/PostgreSQL monolith; do a component-level license and security review before any code reuse. |
| [Bahmni](https://github.com/Bahmni) | Hospital suite assembled from OpenMRS, OpenELIS, and Odoo, with configurable clinician/staff apps and Docker deployment. | Reference for hospital workflows and deployment composition. Do not copy a whole subsystem into this app; assess each repository and transitive license separately. |
| [OpenEMR](https://github.com/openemr/openemr) | Current GitHub release observed `8.5.0` (2026-10-26); broad practice-management/EHR functionality and a different PHP/MySQL-family stack. GNU GPL licensing makes embedded code incompatible with this project's zero-GPL dependency gate. | Compare workflows only; no source import or dependency. Recheck release-specific license and security advisories if the license policy changes. |

### Why SDK reuse beats copying an EHR

The app already pins Medplum's Apache-2.0 FHIR SDK packages at `5.2.18`. The current `GET /patients/:id/fhir` uses the SDK's `getDisplayString`; local patient persistence stays in the tenant-scoped PostgreSQL model. This gives the project FHIR types/utilities without importing another app's patient store, authorization, migrations, UI, and upgrade burden. Recheck exact tag, dependency SBOM, notices, and modified files at each upgrade.

FHIR serialization is not NRCeS profile validation, ABDM sandbox certification, HFR/HPR verification, or production onboarding. NHCX bundles built in this codebase are local artifacts until a real gateway adapter and conformance evidence exist. An ABHA field remains distinct from verified ABHA.

## Feature map and next implementation sequence

| Product pattern | Existing capability | Next proof / edge case |
|---|---|---|
| Queue and appointment reminders | Appointment booking, visit state machine, patient messaging hooks | Test shared-counter load, cancellations, offline queue capture and idempotent replay. |
| EMR, multilingual Rx, patient records | Signed versioned notes, visit history, patient portal, FHIR export | Keep Rx drafts clinician-authored; validate locale-specific PDFs and accessible mobile views. |
| Lab, diagnostics, pharmacy | Lab collection/result verification, critical acknowledgement, FEFO dispensing | Hardware bridge needs a separate HL7/ASTM interface boundary; simulate duplicate analyzer messages and offline reconnect. |
| Hospital ward and billing | Admission/bed/MAR, ward stock indents, IPD GST line splitting and NHCX ledger | Exercise claim query/partial approval, duplicate UTR, partial return, zero balance and explicit discharge completion against real PostgreSQL. |
| Analytics and back-office | Paginated lists, revenue overview, billing export | Reconcile itemized IPD/TPA/advance/TDS vouchers with a real TallyPrime import before production use. |
| Voice/AI assistance | Research proposal only | Add only after a draft-only flow, consent, clinical safety evaluation and data-retention review are specified. |

## Source links

- [Practo Ray plans/features](https://www.practo.com/providers/clinics/ray/plans) and [Ray help navigation](https://help.practo.com/practo-ray/navigation/)
- [Eka Care doctor EMR](https://www.eka.care/s/for-doctors/9-12-24-doctor-campaign)
- [HealthPlix](https://www.healthplix.com/) and [HealthPlix FAQ](https://www.healthplix.com/healthplixfaq)
- [Medplum v5.2.18 release](https://github.com/medplum/medplum/releases/tag/v5.2.18), [products](https://www.medplum.com/products), [access policies](https://www.medplum.com/docs/access/access-policies)
- [OpenMRS releases](https://github.com/openmrs/openmrs-core/releases) and [NOTICE](https://github.com/openmrs/openmrs-core/blob/master/NOTICE.md)
- [Bahmni GitHub organization](https://github.com/Bahmni)
- [OpenEMR v8.5.0 release](https://github.com/openemr/openemr/releases/tag/v8_5_0) and [upstream GPL-3.0 license](https://raw.githubusercontent.com/openemr/openemr/master/LICENSE)
