# 09 — Market Benchmark, Open-Source Clinical UX & Automation Enhancements

> **Benchmark Sources:** OHC CARE (`ohcnetwork/care_fe`, MIT), OpenMRS O3 (`openmrs-esm-patient-chart`, MPL-2.0), Bahmni (AGPL/GPL reference only — concepts adapted clean-room), Medplum (Apache 2.0), HealthPlix, Eka Care, Practo Ray, MocDoc, KareXpert, and NABH Digital Health / DPDP 2023 guidelines.

## 1. Market & OSS Capability Gap Comparison

| Capability | Market / OSS Leaders | Gap Observed in Current App | Adopted Design (Clean-Room in `frontend/`) |
|---|---|---|---|
| **Clinical Safety / CDS** | HealthPlix (drug alerts), OpenMRS O3 (allergy banner), Medplum (FHIR safety checks) | OPD allows prescribing cross-reactive drugs against `KNOWN` allergies & duplicate classes with no warning | Deterministic `clinical-cds.ts`: Penicillin/Beta-lactam/Sulfa/NSAID allergy cross-match, DDI pair warnings (NSAID+anticoagulant, ACEi/ARB+NSAID, Benzodiazepine+CNS), duplicate therapy check |
| **Longitudinal Patient Context** | OpenMRS O3 Chart, Eka Care timeline, HealthPlix 1-click repeat Rx | OPD only loads active visit fields; doctor cannot see prior lab results/critical alerts or copy past Rx on follow-up | `PatientHistoryPanel` inside OPD fetching `/lab/orders?patient_id=`, `/lab/critical-alerts?patient_id=`, & prior patient visits with 1-click **"Copy Medications"** |
| **Acuity & Deterioration Scoring** | OHC CARE (`10BedICU` / NEWS2 escalation), KareXpert IPD | Hardcoded single-threshold BP/SpO2 alert only; no standardized early warning score | Official **NEWS2 (0–20)** score calculator (`RR`, `SpO2`, `SBP`, `Pulse`, `Temp`, `AVPU`) across OPD Vitals & IPD Ward/Nursing Console |
| **Clinician Speed & Shortcuts** | HealthPlix (<30s Rx), OHC `care_fe` keyboard shortcuts | All navigation & template actions require mouse travel across 10+ screens | Global **`Ctrl+K` Command Palette** in `AppShell.tsx` + OPD **`Ctrl+Enter` Save Draft** & quick Rx favorites |
| **Patient Engagement & Token Slip** | Eka Care / Practo WhatsApp automation, ABDM QR Check-In | No printable token slip at Reception and no consent-aware WhatsApp follow-up/Rx dispatch helper | Printable **OPD Token & Visit QR Slip** in Reception + consent-checked **WhatsApp Reminder / Rx Summary** preview modal in Reception/OPD/Lab |
| **Counter Privacy & Auto-Lock** | NABH IMS audit controls, DPDP Act 2023 shoulder-surfing guard | Unattended counter terminals keep decrypted PII visible cleanly until explicit logout | Header **PII Privacy Mask (`Alt+P`)** CSS blur/toggle + **Auto-Idle Lock Screen** (`5m/10m/15m` configurable) inside `AppShell.tsx` |

## 2. Implementation Architecture (Frontend-First Rollout)

```mermaid
flowchart LR
  UI["AppShell (Ctrl+K + Idle Lock + PII Mask)"] --> OPD["OPD Cockpit (CDS Alerts + History Drawer + NEWS2)"]
  UI --> REC["Reception (Token QR Slip + WhatsApp Preview)"]
  UI --> IPD["IPD Ward Console (NEWS2 Acuity Scoring)"]
  CDS["src/lib/clinical-cds.ts (Clean-Room TS Rules)"] --> OPD
  CDS --> IPD
```

## 3. Scope & Clean-Room Boundary
- **Zero Copyleft Contamination:** Concepts studied from Bahmni/OpenMRS/HealthPlix are implemented 100% clean-room in TypeScript/React under our Apache-2.0 workspace (`frontend/`), compatible with existing `backend/` NestJS APIs (`docs/API_CONTRACT.md` unchanged).
- **Human-in-the-Loop Clinical Guard:** CDS allergy/DDI alerts and NEWS2 scores advise clinicians visually with deterministic logic and never replace doctor verification or backend authorization.
