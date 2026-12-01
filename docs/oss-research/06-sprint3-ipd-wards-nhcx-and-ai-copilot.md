# 06 — Sprint 3 Advance Research: IPD Wards/MAR, NHCX Claims & Human-in-Loop AI

> **Scope:** Advance architectural & domain prep for Sprint 3 (Hospital IPD, NHCX Cashless TPA Claims, and Human-in-the-Loop AI Clinical Copilot).

## 1. IPD Ward, Bed Transfer & Nursing MAR (`008-ipd-and-mar.sql`)

- **Bed State Machine:** `AVAILABLE -> RESERVED -> OCCUPIED -> TRANSFER_PENDING -> CLEANING -> AVAILABLE` (`MAINTENANCE` toggle). Enforce max 1 active admission per bed via `EXCLUDE` / partial `UNIQUE (tenant_id, bed_id) WHERE status IN ('RESERVED','OCCUPIED')`.
- **Mid-Stay Bed Transfer & GST Split:** Record `admission_bed_stay(admission_id, bed_id, ward_type, daily_tariff_paise, started_at, ended_at)`. Room rent `> ₹5,000/day` (`500_000` paise) on **non-ICU** stays triggers `5% GST` (no ITC) on that stay's full rent; ICU/CCU/NICU stays remain `0% Exempt` regardless of tariff.
- **Nursing MAR & Clinical/Billing Discharge Split:** `nursing_mar` records 5-rights med administration (`scheduled_at`, `administered_at`, `nurse_id`, `status: GIVEN|HELD|REFUSED`). Doctor signs `CLINICALLY_DISCHARGED` (`DischargeSummaryRecord` NRCeS v6.5.0) independently of `BILL_SETTLED` / `TPA_PENDING`; bed moves to `CLEANING` only after discharge + ward pharmacy return clearance.

## 2. NHCX Cashless TPA Claims (`FHIR R4`)

- **NRCeS NHCX Profiles (`v6.5.0`):** Serialize `CoverageEligibilityRequest`, `Claim` (`use: "preauthorization"` then `"claim"`), `ClaimResponse`, and `PaymentNotice` (`Bundle` linked to `HFR` + `HPR` IDs).
- **TPA Ledger:** Track `claimed_paise`, `approved_paise`, `copay_paise`, `disallowed_paise`, `tds_194j_paise` (`10%` on professional fee base excl. GST), and `net_settled_paise`.

## 3. Human-in-the-Loop AI Clinical Scribe (`en`/`hi`/`mr`)

- **Strict Safety Rule:** AI transcription/SOAP structuring (`complaints`, `assessment`, `language` draft) saves **ONLY as an unsigned `DRAFT`** (`authored_by_ai = true` metadata flag) — **never** auto-signs `clinical_document_version` or writes unreviewed `MedicationRequest` without explicit clinician edit/hash confirmation.
- **Data Minimization:** Strip direct patient identifiers (name/phone/ABHA) before sending dictation audio/text to external LLM/ASR endpoints unless clinic signs a DPDP-compliant DPA.

## 4. OSS Indian Voice ASR & NHCX Bundle Stack (Apache 2.0 / MIT Safe)

- **Vernacular ASR & Translation (`en`/`hi`/`mr`):** Use **Bhashini ULCA** API or self-hosted **AI4Bharat `IndicWhisper` / `IndicTrans2`** (**MIT** / **Apache-2.0**) behind a decoupled Python/HTTP microservice so audio/transcripts never leak PHI to consumer LLM endpoints without a DPDP DPA.
- **NHCX FHIR R4 Resource Chain:** `CoverageEligibilityRequest` → `CoverageEligibilityResponse` → `Claim` (`use: "preauthorization"` | `"claim"`) → `ClaimResponse` (query/approved/deductions) → `PaymentNotice` / `PaymentReconciliation` (UTR settlement + TDS 194J).

## 5. IPD GST/Ward Operations, NHCX Fallbacks & AI Safety Addenda

- **Bed Transfer & Package GST Cutoff (`04` / `07`):** Compute room-day charges using hospital midnight-cutoff (or explicit hourly pro-rata at bed transfer timestamp `started_at`/`ended_at`), applying `5% GST` (no ITC) strictly to non-ICU bed-days `> ₹5,000/day`; surgical/maternity packages must store `component_allocations[]` to unbundle taxable non-ICU room components.
- **IPD Clinical & Ward Indents:** Include OT/Procedure & Anaesthesia notes, Nursing **ward pharmacy indents** (exempt `0%` composite IPD supply vs OPD retail `5%`), and **NRCeS `DischargeSummaryRecord` (`SNOMED 373942005`, `Encounter.class = IMP`)** sections before final discharge clearance.
- **NHCX & Tally Granularity:** Provide legacy TPA/PM-JAY/CGHS PDF/CSV packet export fallback + 30/60/90-day AR aging alongside NHCX FHIR bundles; export IPD/TPA/Corporate bills as **granular Sundry Debtor vouchers** + **Doctor 194J (`10%` TDS on base excl. GST)** Tally journals.
- **AI & Patient Safety:** Any AI-suggested `MedicationRequest` draft must pass deterministic Allergy/eGFR/Schedule-X CDS validation before doctor sign-off; hook post-visit sentiment (`<=3/5` manager alert).
