# 11 — GitHub Built Clinic Repo Evaluation & Necessary Completion Plan

> **Date:** 2026-12-03 | **Purpose:** Audit already-built open-source clinic/hospital repositories on GitHub, decide what to integrate cleanly under Apache-2.0/MIT, reject incompatible/redundant stacks, and implement **only the necessary missing pieces** to complete our application (`docs/BUILD_CHECKLIST.md`).

## 1. GitHub Clinic & Hospital Repositories Evaluated

| GitHub Repository | License & Status | Stack | Reusable Strengths | Integration Decision & Rationale |
|---|---|---|---|---|
| **`medplum/medplum`** (`packages/core`, `packages/fhirtypes`, `examples/medplum-provider`) | **Apache-2.0** (Active) | TypeScript, React, FHIR R4 | `@medplum/core` & `@medplum/fhirtypes` already in `backend/package.json`; clean FHIR `DiagnosticReport`, `Patient`, `Practitioner`, and OpenAPI/Capability discovery patterns | **ADOPT (Already Integrated + Extend):** Keep `@medplum/core` & `@medplum/fhirtypes`; add FHIR `DiagnosticReport` mapper for verified labs + `GET /openapi.json` contract endpoint (`S4.3`). |
| **`ohcnetwork/care_fe` & `care_abdm_fe`** | **MIT** (Active) | React, TypeScript, Tailwind | Live ABDM capability/consent status registry, specialist doctor tagging, clinical safety & discharge gating | **ADOPT CLEAN-ROOM:** Replace hardcoded `SYSTEM_CAPABILITIES` in `compliance/page.tsx` with live `GET /capabilities` (`S4.2`) and wire `PUT /doctors/:id/specialties` in `admin/page.tsx`. |
| **`Avishek-7/Clinic_management_system`** | **MIT** | Next.js, TypeScript, Firebase | Role-based Doctor/Reception views, token generation, session refresh | **SKIP CODE (Pattern Only):** Firebase/Firestore lacks PostgreSQL ACID transactions & `FORCE RLS`. Port only the missing **Staff Session Refresh (`POST /auth/refresh`)** UX into `auth-context.tsx` & `AppShell.tsx` (`S1.4`). |
| **`HospitalRun/hospitalrun-frontend`** | **MIT** (Archived) | React, Redux, CouchDB/PouchDB | Offline-first queue/inventory concepts | **REJECT:** Archived read-only; CouchDB stack incompatible with PostgreSQL RLS. |
| **`adrianhajdin/healthcare`** | **No OSS License** | Next.js, Appwrite, Twilio | Multi-step onboarding form UI | **REJECT:** Unlicensed tutorial repo; Appwrite backend unsuitable for healthcare PHI/RLS. |
| **`fastenhealth/fasten-onprem`** | **GPL-3.0** | Angular, Go | Personal FHIR bundle aggregation | **REJECT:** GPL-3.0 copyleft is incompatible with our Apache-2.0 license gate (`check-licenses.mjs`). |

## 2. Only Necessary Missing Pieces to Complete the Application

Cross-referencing [`docs/BUILD_CHECKLIST.md`](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/BUILD_CHECKLIST.md) against our live `backend/` and `frontend/` trees reveals **5 concrete completion gaps** (zero bloat):

| # | Missing Requirement (`BUILD_CHECKLIST`) | Backend / DB Implementation | Frontend Implementation |
|---|---|---|---|
| **1** | **Staff Session Refresh (`S1.4`)** | Already mounted: `POST /auth/refresh` | Wire `refreshStaffSession()` in `api-client.ts`, `auth-context.tsx`, and `"Extend Shift (8h)"` action in `AppShell.tsx`. |
| **2** | **Doctor Specialty Assignment (`BUILD_CHECKLIST` L4)** | Already mounted: `GET /specialties`, `PUT /doctors/:id/specialties` | Wire interactive specialty assignment controls in `admin/page.tsx`. |
| **3** | **Live Integration Capability Registry (`S4.2`)** | Add `GET /capabilities` reflecting real env/sandbox flags (never claiming `PRODUCTION_CERTIFIED` without evidence) | Replace static `SYSTEM_CAPABILITIES` array in `compliance/page.tsx` with live `GET /capabilities`. |
| **4** | **Statutory Retention Holds (`S4.1`)** | Migration `021-retention-holds-and-openapi.sql` (`retention_hold` table + RLS + grants) + `GET/POST /retention-holds` + `POST /retention-holds/:id/release` | Wire Retention Hold management (`MLC_10Y`, `PCPNDT_2Y`, `NMC_CEA_5Y`, `LITIGATION_HOLD`) in `compliance/page.tsx`. |
| **5** | **OpenAPI Contract & Lab FHIR Export (`S4.3`)** | Add `GET /openapi.json` (OpenAPI 3.1 route/security descriptor) + `GET /lab/orders/:id/fhir` (`@medplum/fhirtypes` `DiagnosticReport`) | Verify OpenAPI + capability + retention + specialty endpoints in `contract-smoke.ts` and backend unit tests. |
