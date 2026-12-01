# 06 — Phased Product Roadmap (Solo MVP → Multi-Branch + AI)

> **Rollout Strategy:** Ship a single modular codebase governed by `TenantTier` feature flags so a solo doctor goes live in `<30 minutes`, while polyclinics and mid-size hospitals activate deeper stations without data migration.

## 1. Phase-by-Phase Capability Breakdown

| Domain | Phase 1: Solo Clinic MVP | Phase 2: Polyclinic, Lab & Pharmacy | Phase 3: Mid-Size Hospital, Multi-Branch & AI |
|---|---|---|---|
| **Target Customer** | Solo practitioners, small 1–2 doc clinics | Multi-specialty polyclinics, clinics with in-house lab/pharmacy | 20–150 bed hospitals, multi-branch clinic chains |
| **Roles Enabled** | `clinic_admin`, `doctor`, `reception`, `patient` | + `nurse`, `lab_tech`, `pharmacist`, `billing`, optional `rmo`/`dietitian`/`educator` | + `super_admin` (multi-branch), Ward/OT Nursing, TPA Desk, Pathologist/Radiologist sign-off |
| **Appointments & Queue** | Slot calendar, walk-in, fuzzy duplicate check, simple 3-step token queue | **Multi-station SSE Queue Engine**, priority scheduling blocks, **Lobby TV (`/display/queue`)** | Cross-branch unified UHID, doctor roster/leave management, multi-branch central call center |
| **EMR & Clinical Care** | Vitals pad (`<18y` parent height), single-screen Doctor e-Rx, specialty templates, regional Rx pictograms (`en`/`hi`/`mr`), immutable sign-off | RMO pre-assessment, Dietitian templates, Educator device checklists, **Specialty RPM (GDM/CGM 14d)**, Drug-Allergy/eGFR CDS | **IPD Ward/Bed State Machine**, Nursing MAR & I&O charts, OT/Procedure notes, **Structured Discharge Summary**, Break-glass access |
| **Lab & Pharmacy** | Basic external lab/Rx PDF upload & print | **In-House LIS/RIS** (barcodes, **90-min TAT SLA** + panic alerts), **Pharmacy FEFO** batch/expiry, Schedule H1, 5% clinic discount | HL7 v2 / ASTM analyzer bridge, PACS/DICOM viewer link, Ward indents/returns, central procurement & inter-branch stock transfer |
| **Patient Front Door** | WhatsApp confirmations, signed Rx PDF delivery, 1-tap UPI link | **Zero-Install Patient Portal (`/patient/*`)** (OTP/ABHA, family switcher, live token tracker, prior report upload, 7-day follow-up) | **Browser WebRTC Teleconsultation**, chronic care adherence streaks, multilingual patient education hub |
| **Billing, GST & TPA** | OPD GST receipt, Cash/Card/UPI QR/Direct UTR, shift close | Retail pharmacy HSN GST (`5%/12%/18%`), package discounts, **TallyPrime Daily Summary XML/JSON** | **IPD Provisional/Final Bill**, Non-ICU `>₹5k` 5% GST splitter, **TPA & NHCX FHIR R4 Claims**, Doctor 194J TDS payouts, Granular Tally AR |
| **Compliance & AI** | Staff RBAC, `auditSensitiveAccess`, **ABDM M1 (ABHA Scan & Share)**, DPDP baseline consent | **ABDM M2 (HIP + FHIR R4)**, DPDP Consent & Retention Lock (`>=3–5 yr`, MLC indefinite), Rule 72h breach runbook | **ABDM M3 (HIU)**, **AI Voice-to-SOAP (`en`/`hi`/`mr`)** + Marathi patient summary, Smart CGM/Lab pattern copilot, Missed-call callback & <=3/5 sentiment alert |

## 2. Progression & Dependency Flow

```mermaid
flowchart LR
  P1[Phase 1: Solo Clinic MVP\nReg + Queue + e-Rx + OPD UPI + M1] --> P2[Phase 2: Polyclinic OS\nMulti-Station SSE + Lab 90m TAT + FEFO Pharma + Portal + M2 + Tally]
  P2 --> P3[Phase 3: Hospital & Chain + AI\nIPD/Bed/OT + GST >5k + NHCX TPA + Multi-Branch + M3 + Voice AI]
```

## 3. Non-Functional & Release Readiness Gates

1. **Performance & Offline Resilience:** Low-bandwidth Service Worker caching for patient portal (`en`/`hi`/`mr`) and offline-tolerant reception queue fallback on flaky tier-2/3 clinic broadband.
2. **Database & State Integrity:** Transactional state machines with `Idempotency-Key` on all tokens, orders, dispenses, and payments; append-only versioned addendums on locked clinical records.
3. **Zero-Leakage Financial Audit:** Automated GST test suite covering bed transfers across `<=₹5,000` vs `>₹5,000` non-ICU vs ICU, OPD vs IPD pharmacy tax split, and Tally XML/JSON schema validation.
4. **Regulatory Certification Gates:** NHA ABDM sandbox/WASA validation (M1 -> M2 -> M3 + NHCX), NRCeS FHIR R4 profile validator pass, and DPDP Rule 7/8/10 audit readiness.
5. **UX & Accessibility:** Responsive verification across `360px` mobile, `768px` tablet, and `1440px` desktop; keyboard-fast Doctor Cockpit (`<60s` repeat Rx target).
