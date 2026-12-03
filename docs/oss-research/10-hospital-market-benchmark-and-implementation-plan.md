# 10 — Hospital Market Benchmark, Data Protection & Automation Implementation Plan

> **Date:** 2026-12-02 | **Scope:** Commercial HMS/EHR leaders + Permissive OSS clean-room benchmarks -> Incremental implementation in `backend/`, `database/`, `frontend/` (Apache 2.0).

## 1. Market & Open-Source Benchmark Matrix

| Product / Repo | License / Segment | Where They Lead Today | Data Protection & Security Controls | High-Impact Automations | Clean-Room Adoption Plan |
|---|---|---|---|---|---|
| **Epic (Hyperspace / MyChart)** | Commercial Enterprise | SmartPhrases (`.dot`), Order Sets (CPOE), Best Practice Advisories (BPA), In-Basket escalation | Break-the-Glass emergency override w/ mandatory reason + post-access audit; idle lock; role/department scoping | 1-click condition order sets, renal/pregnancy dosing CDS, automated post-discharge follow-up | **Adopt clean-room:** `.dot` SmartPhrases, OPD Order Basket (Rx + Labs), eGFR/Pregnancy CDS, Break-Glass (`60m` TTL + review) |
| **OHC CARE (`ohcnetwork/care_fe`, `care`)** | **MIT** (India ICU/HMS) | Structured Clinical Notes, NEWS2 deterioration scoring, Patient Shifting, Discharge Summary, Inventory expiry | Facility/ward RBAC, audit trails, immutable signed encounter summaries | Auto-NEWS2 escalation bands, bed-transfer checklists, stock/warranty expiry alerts | **Adopt clean-room:** Structured **SBAR Shift Handover** & Discharge checklist in `/ipd`, expiry horizon buckets |
| **Medplum (`medplum/medplum`)** | **Apache 2.0** (Already in `backend/`) | FHIR R4 `AuditEvent`, `PatientSummary` + `Timeline`, `QuestionnaireForm`, server-side Bots & Subscriptions | Built-in CRUD audit trail, strict OAuth/scope enforcement, HIPAA/SOC2-ready schema | Event-driven Bots creating follow-up `Task`s on abnormal labs or intake forms | **Adopt clean-room:** Tamper-evident SHA-256 audit hash chain + verification endpoint, longitudinal patient timeline |
| **OpenMRS O3 (`openmrs-esm-patient-chart`)** | **MPL-2.0** | Modular **Order Basket** (stage meds + labs + procedures), Allergy severity banners, Vitals trend & Attachments | Encounter-locked clinical permissions, session timeout, allergy prominence | Unified multi-order validation & single-action encounter sign-off | **Adopt clean-room:** Unified OPD Order Basket staging Rx meds + Lab orders in 1 workflow |
| **HealthPlix / Eka Care / Practo Ray** | Commercial India OPD | `<30s` Rx authoring, specialty macros, 1-click repeat Rx, ABHA locker & WhatsApp recall | ABHA/OTP consent capture, encrypted transport, clinic-owned patient registry | Auto follow-up nudges, drug-allergy/renal alerts, lab PDF WhatsApp triggers | **Adopt clean-room:** Specialty `.dot` macros + renal eGFR/pregnancy guards + patient DSAR summary export |
| **KareXpert / MocDoc / OpenELIS** | Commercial India HMS / **MPL-2.0** LIS | NABH CQI KPIs (ALOS, 30d readmission, Lab TAT), Lab **Delta Checks**, FEFO near-expiry & reorder automation | Tamper-proof NABH MOM/AAC/HIC audit trails, dual-control refunds, masked lobby displays | Automated Lab delta check alerts, 30/60/90d expiry buckets, low-stock reorder queues, GRN batch receipt | **Adopt clean-room:** Lab Delta Check engine in `/lab`, Pharmacy GRN + 30/60/90d expiry/reorder in `/pharmacy`, NABH KPIs in `/admin` |

## 2. Architecture & Security Hardening Target

```mermaid
flowchart TB
  subgraph ClinicalSpeed["1. Clinical Speed & Safety (OPD / IPD / Lab)"]
    SP["SmartPhrases (.dot) & Order Sets"] --> OB["Unified OPD Order Basket (Rx + Lab)"]
    CDS["CDS: Allergy + DDI + eGFR Renal + Pregnancy"] --> OB
    SBAR["IPD SBAR Handover & NEWS2"] --> IPD["IPD Ward Console"]
    DELTA["Lab Delta Check + Critical Thresholds"] --> LAB["Lab TAT Workbench"]
  end
  subgraph SupplyChain["2. Pharmacy Supply Automation"]
    GRN["Idempotent GRN Stock-In (POST /pharmacy/batches)"] --> EXP["30/60/90d Expiry & Reorder Queue"]
  end
  subgraph DataProtection["3. Data Protection & Compliance"]
    CHAIN["SHA-256 Audit Hash Chain + GET /audit/verify"]
    BG["Audited Break-Glass (60m TTL + Admin Review)"]
    DSAR["DPDP Patient DSAR Summary Export"]
  end
  subgraph Quality["4. NABH Quality & Scale"]
    AN["Server-Side Analytics + NABH CQI (ALOS, Lab TAT%, Occupancy)"]
  end
```

## 3. Incremental Implementation Sequence (One-by-One)

1. **Clinical Speed & Safety (`frontend/src/lib/clinical-order-sets.ts`, `clinical-cds.ts`, `opd/page.tsx`, `ipd/page.tsx`):**
   - SmartPhrases (`.dm2`, `.htn`, `.uri`, `.gdm`, `.acs`, `.uti`) & 1-click Specialty Order Sets that populate Rx + stage Lab Orders in a unified **OPD Order Basket**.
   - **Renal eGFR (CKD-EPI / Cockcroft-Gault)** dosing cautions + **Pregnancy/Lactation** teratogen alerts + **Pediatric** safety checks in `clinical-cds.ts`.
   - Auto-populated **SBAR Shift Handover** generator & Discharge Readiness checklist in `ipd/page.tsx`.
2. **Lab Intelligence (`frontend/src/lib/lab-intelligence.ts`, `lab/page.tsx`):**
   - Automated **Lab Delta Check** comparing new numeric results vs. prior verified results for the same patient/test (e.g., Creatinine `>=50%` or `+0.3 mg/dL`, Hb drop `>=2.0 g/dL`, K+ shift `>=1.0 mmol/L`) + live critical-value pre-warning before submission.
3. **Pharmacy GRN, Expiry & Reorder Automation (`backend/`, `frontend/src/app/(app)/pharmacy/page.tsx`):**
   - Port idempotent `POST /pharmacy/batches` GRN stock-in to `backend/` + add GRN form in `/pharmacy`.
   - Add automated **Expired / <=30d / 31–90d** expiry horizon filter, **Low-Stock Reorder Queue** (`qty <= reorder_level`), and potential expiry-loss INR indicator.
4. **Data Protection: Audit Hash-Chain, Break-Glass & DSAR (`database/014-security-audit-chain-and-break-glass.sql`, `backend/`, `compliance/page.tsx`):**
   - Per-tenant SHA-256 hash chain (`prev_hash`, `entry_hash`) on `audit_event` + `GET /audit/verify` cryptographic integrity check UI.
   - Time-bounded `60m` **Break-Glass Emergency Access** (`POST /patients/:id/break-glass`, `GET /break-glass`, `POST /break-glass/:id/review`) with mandatory emergency reason and compliance sign-off.
   - DPDP **DSAR Health Summary Export** (`GET /patients/:id/dsar-export` / portal summary) showing consent state, retention locks, and masked/decrypted scope.
5. **Scale Pagination & NABH Quality Dashboard (`backend/`, `admin/page.tsx`, `dashboard/page.tsx`):**
   - Port `limit`/`offset` pagination headers (`X-Total-Count`, `X-Next-Offset`), `/visits` search/state/doctor filters, and `GET /analytics/overview` (extended with **ALOS**, **Bed Occupancy %**, **Lab TAT Compliance %**, **Unacknowledged Critical Alerts**, **Near-Expiry Stock Value**, and **Pending Break-Glass Reviews**) into `backend/` and wire `/admin` & `/dashboard`.

## 4. License & Clean-Room Guardrail
- Zero code copied from GPL-3.0 (`OpenEMR`, `Frappe Health`) or AGPL-3.0 (`Bahmni`). All implementations are original TypeScript/SQL under Apache 2.0.
