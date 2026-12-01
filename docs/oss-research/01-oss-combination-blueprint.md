# 01 — Open-Source Combination Blueprint & NRCeS FHIR R4 v6.5.0

> **Goal:** Release an open-source Indian Clinic/Hospital OS under **Apache 2.0** (or MIT) with zero GPL/AGPL license contamination, aligned with Codex's Next.js + NestJS + PostgreSQL modular monolith (`docs/architecture/01`) and **NRCeS ABDM FHIR R4 IG v6.5.0**.

## 1. Open-Source EHR/HIS Audit

| Project | Version / Repo | Stack | License | Audit Verdict |
|---|---|---|---|---|
| **Medplum** | `v5.x` (`medplum/medplum`) | TypeScript, React, Node.js, PostgreSQL, FHIR R4 | **Apache 2.0** | **EMBED LIBS / OPTIONAL SIDECAR:** Ideal `@medplum/fhirtypes`, `@medplum/core`, `@medplum/react` TypeScript SDKs |
| **Danphe EMR** | `v3.x` (`opensource-emr/...`) | .NET, Angular, MS SQL Server | **MIT / Custom (`licence.sql` check required)** | **UX PATTERN ONLY:** Incompatible .NET/MSSQL stack & mixed fork licenses; study South Asian OPD/IPD/Lab/Billing flows cleanly |
| **Marley Health / Frappe** | `v14–v16` (`frappe/health`, `earthians/marley`) | Python (Frappe), Vue 3, MariaDB | **GPL-3.0** | **DO NOT EMBED (UX ONLY):** Strong copyleft; borrow clean-room appointment/practitioner-schedule & therapy UX patterns |
| **Bahmni / OpenMRS** | `v2.1.0` (`Bahmni/*`, OpenMRS core) | Java, Spring, Angular/React, Odoo | **MPL-2.0 + AGPL-3.0 / GPL** | **DO NOT EMBED (UX ONLY):** Mixed AGPL/GPL & Java/Odoo footprint; reference clinical encounter & ward UX cleanly |
| **OpenEMR** | `v8.5` (`v8_5_0`, `openemr/openemr`) | PHP, MySQL | **GPL-3.0** | **DO NOT EMBED:** Strong copyleft + PHP stack; reference only for mature e-Rx/demographics edge cases |
| **Orthanc** | Core + DICOMweb/Stone | C++, REST, DICOM | **GPLv3+** (Core) / **AGPLv3** (some viewers) | **MICROSERVICE ONLY (Phase 3):** Run as isolated external PACS node over DICOM/REST; avoid AGPL web viewer plugins or isolate |
| **OpenELIS Global** | Enterprise LIS | Java, PostgreSQL, FHIR/HL7 | **MPL-2.0** | **OPTIONAL MICROSERVICE (Phase 2/3):** Connect over HL7 v2 / FHIR API for high-volume reference labs if needed |

## 2. Component Reuse Matrix

| Hospital Module | Strategy | Selected Component / Pattern | Rationale & License Safety |
|---|---|---|---|
| **Auth / RBAC & Tenancy** | **Build Clean-Room** | NestJS Guards + PostgreSQL `FORCE RLS` (`tenant_id` + `branch_id`) + Staff JWT / Patient OTP | Neither Medplum nor OpenEMR enforces India-specific dual Staff/Patient family switcher + DPDP `auditSensitiveAccess` out of box |
| **FHIR Patient & Record Store** | **Embed Libs + Clean DB** | Embed **`@medplum/core` + `@medplum/fhirtypes` (Apache 2.0)** in NestJS/Next.js; PostgreSQL JSONB/relational hybrid + HAPI FHIR CLI validator (Apache 2.0) | Zero GPL risk; keeps PostgreSQL RLS ACID control (Medplum server optional as Phase 2/3 FHIR façade if needed) |
| **OPD Queue, EMR & e-Rx** | **Build Clean-Room + Embed Types** | Next.js Cockpit + `@medplum/fhirtypes` + clean-room UX inspired by HealthPlix/Danphe/Marley | Enables `<60s` Indian e-Rx, `en`/`hi`/`mr` dosage pictograms, immutable `LOCKED` versions, and Telemedicine Schedule X blocks |
| **IPD / Bed / Ward / OT** | **Build Clean-Room** | PostgreSQL bed state machine + Ward MAR inspired by Danphe EMR / Bahmni ward UX | Clean-room TypeScript avoids `.NET`/GPL/AGPL entanglement; integrates India >₹5k non-ICU room GST splitting natively |
| **Lab (LIS) & Radiology (RIS)** | **Clean-Room Core + Microservice Bridge** | Phase 2: Built-in LIS + Windows ASTM/HL7 bridge; Phase 3 optional: **Orthanc** (DICOM PACS) / **OpenELIS** (high-vol LIS) via network API | Built-in LIS covers 90m TAT & clinic analyzers cleanly; Orthanc/OpenELIS stay strictly decoupled over DICOM/REST/HL7 |
| **Pharmacy & India GST Billing** | **Build Clean-Room** | FEFO batch ledger + Schedule H1 + effective-dated GST/TDS + TallyPrime XML/JSON inspired by Danphe/Odoo flows | Indian GST (`>₹5k` room, Sep 2025 0%/5% pharma slabs, 194J TDS, NHCX) does not exist in US/EU OSS EHRs |
| **WhatsApp & ABDM / NHCX** | **Build Clean-Room + Adapter** | Dedicated NestJS outbox/adapter (`Meta Cloud API`, `ABDM M1–M3`, `Fidelius`, `Razorpay/PhonePe`) | India-specific regulatory & consent recheck invariants |

## 3. License Compatibility Rules (Apache 2.0 / MIT Clean Repo)

```mermaid
flowchart LR
  Core[Our Core Repo: Apache 2.0] -->|npm/import OK| A2[Apache 2.0 / MIT / BSD / ISC\nMedplum SDK, NestJS, Next.js, HAPI CLI]
  Core -.->|NEVER link or copy| GPL[GPL-3.0 / AGPL-3.0\nOpenEMR, Marley/Frappe, Bahmni AGPL, Odoo]
  Core -->|Network API ONLY\nREST / DICOM / HL7| Ext[Isolated External Services\nOrthanc PACS, OpenELIS]
```

1. **Allowlist for Direct Code/NPM Dependencies:** `Apache-2.0`, `MIT`, `BSD-2/3-Clause`, `ISC`, `CC0-1.0` (HL7 FHIR specs). Run automated license-checker (`license-checker` / CI gate) failing builds on `GPL*`, `AGPL*`, or unknown licenses.
2. **Strict Clean-Room Firewall:** Never copy code, SQL DDL, or templates from **OpenEMR (GPL-3.0)**, **Marley/Frappe (GPL-3.0)**, **Bahmni AGPL/GPL**, or **Danphe EMR** (due to mixed fork `licence.sql` clauses). Document inspiration as behavioral specs only.
3. **External Microservice Rule:** **Orthanc (GPLv3+)** or **OpenELIS (MPL-2.0)** may ONLY run in separate containers/hosts communicating strictly over standardized network protocols (`DICOM`, `REST`, `HL7 v2`, `FHIR R4`), documented as optional deployment bring-your-own adapters.

## 4. NRCeS ABDM FHIR R4 IG (`v6.5.0`) — Sprint 1 Resource Spec

Canonical base: `https://nrces.in/ndhm/fhir/r4/StructureDefinition/` | Terminologies: SNOMED CT (`http://snomed.info/sct`), LOINC (`http://loinc.org`), ABHA (`https://healthid.ndhm.gov.in`).

| Resource | Profile URL (`.../StructureDefinition/<Name>`) | Mandatory Elements (`1..1` / `1..*`) | Key Extensions & Sprint 1 Implementation Notes |
|---|---|---|---|
| **Patient** | `.../Patient` | `identifier` (`1..*`), `name` (`1..*`), `gender` (`1..1`) | `identifier.system = https://healthid.ndhm.gov.in` for ABHA # + local UHID; optional address LGD state/district; permit unknown DOB/phone locally (`TMP` UHID) before ABHA link |
| **Practitioner** | `.../Practitioner` | `identifier` (`1..*`), `name` (`1..*`) | `identifier` = HPR ID and/or NMC/State Medical Council Reg No. (required before signing `MedicationRequest` / Teleconsult) |
| **Appointment** | `.../Appointment` | `status` (`1..1`), `participant` (`1..*`, each with `status`) | Participants link `Patient` + `Practitioner`; map local states (`BOOKED/CHECKED_IN/CANCELLED`) to FHIR (`booked/fulfilled/cancelled`) |
| **Encounter** | `.../Encounter` | `status` (`1..1`), `class` (`1..1`), `subject` (`1..1` → Patient) | `class` = `AMB` (OPD walk-in/booked) or `VR` (teleconsult); optional `Encounter-type` extension; links `appointment` & `participant` |
| **MedicationRequest** | `.../MedicationRequest` | `status` (`1..1`), `intent` (`1..1`=`order`), `medication[x]` (`1..1`), `subject` (`1..1`), `requester` (`1..1` → Practitioner), `authoredOn` (`1..1`) | `medicationCodeableConcept` bound to SNOMED CT (preserve free-text fallback when local Indian brand uncoded); `dosageInstruction` with SNOMED route + `en`/`hi`/`mr` patient text |
