# 03 — Core Clinical Workflows (OPD, EMR, IPD, Lab/RIS, Pharmacy)

> **Architectural Core:** Transactional PostgreSQL state machines + live SSE event bus + reliable outbox (`worker.ts`) for WhatsApp/SMS notifications.

## 1. Appointment, Queue & Multi-Station Token Engine

- **Configurable Routing:** Solo clinic uses streamlined `CHECKED_IN -> IN_CONSULT -> COMPLETED`; Polyclinic enables multi-station routing (`RECEPTION -> BILLING -> VITALS -> LAB -> ALLIED (RMO/DIET) -> DOCTOR -> PHARMACY -> EDUCATOR -> EXIT`).
- **Scheduling Rules:** Slot blocks support clinical/travel priority tags (e.g., morning blocks for fasting/outstation/GDM/pediatric; afternoon/evening for local/follow-up) + walk-in buffer capacity.
- **Live Queue Controls:** QR/WhatsApp self check-in, doctor session pause/delay broadcast, skip/recall (`NO_SHOW` after 2 recalls), priority override, and privacy-safe Lobby TV (`/display/queue`: Token # + Masked Initials + Station).

```mermaid
stateDiagram-v2
  [*] --> BOOKED
  BOOKED --> CHECKED_IN: QR / Reception Check-in (Token Issued)
  CHECKED_IN --> IN_TRIAGE_VITALS: Station Routed
  IN_TRIAGE_VITALS --> IN_LAB_SAMPLE: Lab Ordered
  IN_TRIAGE_VITALS --> WAITING_DOCTOR: No Pre-Consult Lab
  IN_LAB_SAMPLE --> WAITING_DOCTOR: Sample Taken / Result Ready
  WAITING_DOCTOR --> IN_CONSULT: Doctor Calls Token
  IN_CONSULT --> AT_PHARMACY_EDUCATOR: Rx Signed
  AT_PHARMACY_EDUCATOR --> COMPLETED: Dispensed & Settled
  BOOKED --> NO_SHOW: Cutoff Elapsed
  CHECKED_IN --> CANCELLED: Patient Left / Refunded
```

## 2. OPD Vitals, EMR & e-Prescription Workflow

| Stage | Key Inputs & Rules | Safety & Compliance Guardrails |
|---|---|---|
| **Vitals & Triage** | Height, Weight, auto-BMI, BP (sitting/standing), SpO2, Temp, Pulse, Pain score | Mandatory **parents' heights for `<18y`**; optional dual-verify flag; instant alert on critical BP (`>=180/120`), fever, or hypoglycemia (`<70 mg/dL`) |
| **Pre-Consult / History** | Chief complaints, prior Rx/lab OCR upload, HPI, complication screening, med reconciliation | RMO/Nurse drafts structured history; **never auto-signed** into final clinical note without Doctor review |
| **Doctor Cockpit** | Persistent top safety banner (Allergies, Pregnancy/GDM, Renal eGFR, Cardiac/Anticoagulant), longitudinal HbA1c/BP/CGM trends | Single-screen view; specialty SOAP templates; optional voice-to-SOAP AI assist (human-in-the-loop review required) |
| **e-Prescription (`e-Rx`)** | Generic + Brand search, dose/freq/duration calculator, `en`/`hi`/`mr` dosage pictograms (morning/noon/night, before/after food) | **CDS Checks:** Drug-Allergy, Drug-Drug, Pregnancy, eGFR dose alert. **Drug Schedules:** Schedule H1 flagged; **Schedule X/NDPS blocked on teleconsult** |
| **Sign-Off & Follow-Up** | Digital signature + NMC/State Reg No.; auto-sets follow-up window (e.g., 7-day free follow-up tag) | Status becomes `LOCKED`. Post-sign corrections create **append-only addendums** (`actor`, `reason`, `timestamp`). PDF pushed via WhatsApp + Portal |

## 3. IPD Admission, Bed/Ward Management & Discharge

```mermaid
stateDiagram-v2
  [*] --> AVAILABLE
  AVAILABLE --> RESERVED: Pre-Admit / TPA Approved
  RESERVED --> OCCUPIED: Patient Admitted
  OCCUPIED --> TRANSFER_PENDING: Bed/Ward Transfer
  TRANSFER_PENDING --> OCCUPIED: New Bed Assigned
  OCCUPIED --> CLEANING: Discharged / Vacated
  CLEANING --> AVAILABLE: Housekeeping Sign-off
  AVAILABLE --> MAINTENANCE: Engineering Block
  MAINTENANCE --> AVAILABLE: Cleared
```

- **Ward & Bed Hierarchy:** `Branch -> Floor/Wing -> Ward/Unit (General, Twin, Single Deluxe, Suite, ICU, NICU, HDU) -> Bed/Room` with linked base tariff & GST taxability flag (`ICU = Exempt`, `Non-ICU > ₹5,000/day = 5% GST`).
- **Bed Transfer Edge Case:** Mid-stay transfers (e.g., ICU → Single Room) snapshot exact hourly/midnight-cutoff timestamps so billing computes split GST per bed-day accurately.
- **Inpatient Clinical Flow:** Admission Note & Consent → Daily Doctor IPD Rounds → Nursing MAR (Medication Administration Record with 5-rights check) & Shift Vitals/I&O Chart → OT/Procedure Scheduling & Anaesthesia Notes → **Structured Discharge Summary** (Diagnosis ICD-10, Hospital Course, Procedures, Discharge Rx, Follow-up, Red-flag signs) → Clearance (`Clinical + Pharmacy Return + Billing/TPA`) before bed moves to `CLEANING`.

## 4. Lab (LIS) & Radiology (RIS) Closed-Loop Workflow

| Step | Actor / System | Operational & SLA Rules |
|---|---|---|
| **1. Order Creation** | Doctor / Reception | Auto-links tariff, fasting/prep instructions; creates `LAB_ORDER` or `RAD_ORDER` |
| **2. Sample / Modality** | Phlebotomist / Tech | Barcode label print (`sample_id`, `patient_uhid`, `test_code`); timestamp `SAMPLE_COLLECTED` starts **SLA timer** |
| **3. SLA & Processing** | `worker.ts` / Analyzer | Default **90-min TAT** for urgent OPD panels (amber alert at `65m`, red escalation at `80m`); HL7 v2 / ASTM LIS bridge for auto-import; DICOM/PACS URL for RIS |
| **4. Critical Value** | Lab Tech / System | Out-of-panic-range values (e.g., K+ `>6.5`, Glucose `<45`, Troponin+) trigger immediate Doctor/Ward escalation & acknowledgment log |
| **5. Verify & Deliver** | Pathologist / Radiologist | Digital sign-off locks report -> triggers SSE update, Patient Portal vault, ABDM FHIR `DiagnosticReport`, & WhatsApp PDF |

## 5. Pharmacy & Inventory (FEFO Batch/Expiry)

- **Dispensing Flow:** Signed `e-Rx` streams to Pharmacy queue -> Pharmacist selects batches via **FEFO (First-Expired, First-Out)** -> flags generic substitutes (with Doctor/patient consent per clinic policy) -> prints dosage labels -> deducts atomic stock ledger -> logs counseling checklist.
- **Inventory & Regulatory Controls:**
  - **Batch & Expiry Tracking:** `batch_no`, `expiry_date`, `mrp`, `purchase_rate`, `gst_slab`, `hsn_code`; automated alerts at **90 / 60 / 30 days** to expiry + hard block on expired batch dispensing.
  - **Schedule H1 / X Register:** Mandatory automated register capturing Doctor Reg No., Patient Name/Address, Drug, Batch, Qty dispensed.
  - **IPD Ward Indents & Returns:** Nursing raises ward indent -> Pharmacy issues to IPD bill -> unused sealed strips returned via Pharmacy Return Credit before IPD final discharge clearance.
