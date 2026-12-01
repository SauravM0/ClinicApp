# 05 — Indian Healthcare Compliance & Interoperability Standards

> **Regulatory Pillars:** ABDM (NHA), HL7 FHIR R4 (NRCeS), DPDP Act 2023 & Rules 2025, Clinical Establishments Act (CEA), NMC Ethics, Telemedicine Guidelines 2020, PCPNDT & Drugs Rules.

## 1. ABDM / ABHA Milestones (M1, M2, M3 & Registries)

| Milestone | Scope & Technical Requirement | Core Product Integration |
|---|---|---|---|
| **Registries** | **HFR** (Health Facility Registry) & **HPR** (Healthcare Professionals Registry) | Mandatory onboarding fields for every `branch_id` and prescribing `doctor` |
| **M1 (ABHA)** | Create/verify 14-digit ABHA & ABHA Address via Aadhaar/Mobile OTP; Scan & Share QR | Reception walk-in/QR check-in + Patient Portal profile linking |
| **M2 (HIP)** | Generate Care Contexts, link visits, respond to consent-based fetch via encrypted **Fidelius** ECDH | Auto-publish signed e-Rx, OPD Consult, Lab Report, Discharge Summary as FHIR R4 |
| **M3 (HIU)** | Raise patient consent requests, receive & decrypt longitudinal external records from other facilities | Doctor Cockpit "External ABDM History" drawer gated by active consent artifact |
| **NHCX** | FHIR R4 pre-auth, query, claim & remittance exchange with insurers/TPAs | Billing/TPA module (`04-billing-insurance-and-gst.md`) |

```mermaid
flowchart LR
  M1[M1: Scan & Share / ABHA Auth] --> M2[M2: HIP Care Context + FHIR R4 Push]
  M2 --> M3[M3: HIU Consent Request + Decrypt via Fidelius]
  M3 --> NHCX[NHCX: FHIR Cashless Claims]
```

## 2. HL7 FHIR R4 (NRCeS India Profiles)

- **Mandatory NRCeS Profiles:** `OPConsultRecord`, `PrescriptionRecord`, `DiagnosticReportRecord`, `DischargeSummaryRecord`, `ImmunizationRecord`, `WellnessRecord`, `HealthDocumentRecord`.
- **Standard Terminologies:** **SNOMED-CT** (clinical findings, diagnoses, allergies, substances), **ICD-10 / ICD-11** (morbidity/claims coding), **LOINC** (lab observations & panels), **NRCeS Drug Code / SNOMED** (medications).
- **Mapping Rule:** Internal relational tables must store `code_system`, `code_value`, and `display_text` alongside free-text entries so FHIR R4 serializers never emit uncoded clinical artifacts when ABDM is enabled.

## 3. DPDP Act 2023 & DPDP Rules 2025 (G.S.R. 846(E), Notified Nov 2025)

- **Phased Commencement:** Rules 1, 2, 17–21 (DPBI setup) immediate; Rule 4 (Consent Managers) at **12 months (Nov 2026)**; core operational Rules 3, 5–16, 22–23 at **18 months (May 2027)**. Build compliance readiness ahead of May 2027 enforcement.
- **Role Split:** **Clinic / Hospital = Data Fiduciary** (determines clinical/billing purpose, holds patient relationship & consent); **SaaS Platform = Data Processor** (bound by DPA + Rule 6 safeguards, acts strictly on fiduciary instructions).

| Mandate | Legal Requirement | System Implementation Rule |
|---|---|---|
| **Notice & Granular Consent (Rule 3)** | Clear, itemized purpose notice in English/8th-Schedule languages (`mr`, `hi`, etc.); easy withdrawal | Versioned `ConsentArtifact` ledger per purpose (`clinical_care`, `whatsapp_updates`, `abdm_share`, `analytics`); withdrawal halts optional comms |
| **Minors (`<18y`) — Rules 10–12 & Sch. IV** | **Verifiable Parental Consent (VPC)** required; no behavioral tracking/profiling/ads. **Schedule IV** grants narrow clinical/healthcare exemptions strictly for care delivery & child safety | Parent OTP + DigiLocker/ID token for portal/RPM; Schedule IV exempts essential care delivery while strictly prohibiting tracking/marketing |
| **Security Safeguards (Rule 6)** | Encryption, masking, RBAC, backups, processor DPA, and **1-year minimum** access/audit log retention | Envelope encryption, `auditSensitiveAccess` append-only log + WORM archive (`>=1 yr` min) |
| **Breach Notification (Rule 7)** | Notify affected Data Principals without undue delay + **initial intimation without delay** and **detailed report to DPBI within 72 hours** (align with CERT-In **6-hr** cyber rule) | Automated incident runbook, breach-scope audit export, & templated patient notice |
| **Purpose Expiry & Erasure (Rule 8)** | Erase personal data when purpose ends unless statutory retention applies (Sec 8(7)) | **Legal Hold / Retention Schedule** blocks premature clinical purge; scrubs non-statutory marketing/comms metadata |

## 4. State & Record-Specific Statutory Retention Schedule (No Blanket Indefinite Rule)

| Record Class & Authority | Statutory Retention Rule | Product Hold Behavior |
|---|---|---|
| **OPD / IPD Clinical Case Sheets** (NMC IMC Regs 2002 / CEA / NABH) | **3 years** min from treatment start (NMC); **5 years** recommended / NABH OT & anesthesia; state rules may extend | `retention_schedule` keyed by `state_code` + `record_class`; default `5 years` |
| **PCPNDT Form F & USG Scans** (PCPNDT Rules 1996, Rule 9(6)) | **2 years** minimum from test/counselling date, OR **until final disposal of legal proceedings**, whichever is later | `pcpndt_form_f` sets `min_retain_until = +2y` + `litigation_hold` flag if investigation active |
| **Medico-Legal Cases (MLC)** (DGHS OM + State Hospital Manuals) | **10 years** minimum (DGHS central standard) OR **until final disposal of court/legal proceedings**; state manuals may prescribe longer | `is_mlc = true` sets `min_retain_until = +10y` (or state rule) + requires explicit `legal_hold` review before archival/purge |
| **Telemedicine Guidelines 2020** | Explicit consent (if doctor/staff-initiated), RMP Reg No. on e-Rx, List O/A/B rules, **strict ban on Schedule X / NDPS** | Teleconsult encounter type disables Schedule X/NDPS drugs in e-Rx builder |
| **Drugs & Cosmetics / Pharmacy** | Schedule H1 mandatory dispense log; generic names legible/CAPS; valid batch/expiry | Automated Schedule H1 register export + hard block on expired batch dispensing |
| **IT Act / Bharatiya Sakshya** | Tamper-proof digital records with hash/audit trail for evidentiary validity | Immutable post-sign clinical snapshots + cryptographic checksum/signature metadata |
