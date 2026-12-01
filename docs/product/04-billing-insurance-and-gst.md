# 04 — Billing, Insurance (TPA/NHCX) & Indian GST

> **Design Goal:** Zero-leakage OPD/IPD revenue cycle with line-item GST classification, split-tender reconciliation, NHCX cashless claims, and clean TallyPrime XML/JSON sync.

## 1. Invoice Lifecycle & Split-Payment Rules

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PROVISIONAL: IPD Running Bill / Estimate
  PROVISIONAL --> FINALIZED: Discharge / OPD Checkout Locked
  DRAFT --> FINALIZED: Instant OPD / Pharmacy POS
  FINALIZED --> PARTIALLY_PAID: Advance / Split Tender / Pending TPA
  PARTIALLY_PAID --> PAID: Balance Settled
  FINALIZED --> PAID: Full Settlement
  PAID --> REFUNDED: Credit Note Issued (Admin Approved)
  DRAFT --> VOIDED: Cancelled Pre-Settlement
```

- **Idempotency & Numbering:** All invoice/payment mutations require `Idempotency-Key`; sequential branch-wise GST invoice series (`INV/<BRANCH>/<FY>/<SEQ>`) and Credit Note series (`CN/<BRANCH>/<FY>/<SEQ>`) — finalized invoices are **never deleted**, only adjusted via Credit Notes.
- **Supported Split Tenders:** Single invoice settles across multiple modes simultaneously (`Cash` + `UPI QR / Razorpay Link` + `Direct UPI UTR` + `Card POS` + `Patient Advance Deposit` + `TPA Credit`).
- **Auto-Discount & Package Engine:** Rule-driven discounts (e.g., 5% in-house pharmacy discount, new-patient specialty package discount, corporate panel tariff) evaluated before tax; manual overrides capped by RBAC (`<=5%` / `<=10%`, else `clinic_admin` approval).
- **Cashier Shift Reconciliation:** Mandatory shift close report balancing system totals (`Cash`, `Card`, `UPI`, `Refunds`) against physical drawer & gateway settlement IDs.

## 2. Indian GST Rules Engine (Exempt vs. Taxable Matrix)

| Supply Category | GST Rate | ITC Eligible | Condition / Nuance (India GST) | SAC / HSN |
|---|---|---|---|---|
| **Doctor Consultation & OPD Care** | **0% (Exempt)** | No | Clinical services by clinical establishment / RMP | SAC 9993 |
| **Diagnostics (Pathology / Radiology)** | **0% (Exempt)** | No | Prescribed clinical diagnosis; remains exempt even if IPD room >₹5,000/day | SAC 9993 |
| **IPD Room Rent — ICU / CCU / NICU** | **0% (Exempt)** | No | Critical care units exempt regardless of daily tariff | SAC 9993 |
| **IPD Room Rent — Non-ICU `<= ₹5,000/day`** | **0% (Exempt)** | No | Calculated per room/bed-day (excluding food/packages unless bundled) | SAC 9993 |
| **IPD Room Rent — Non-ICU `> ₹5,000/day`** | **5% GST** | **No** | Tax applies to **entire room rent amount** (not just excess over ₹5,000); does NOT taint consults/labs/IPD drugs | SAC 9993 |
| **IPD Medicines & Consumables** | **0% (Exempt)** | No | Composite supply of healthcare to admitted in-patients | Composite |
| **OPD / Retail Pharmacy Sales** | **0% / 5% / 12% / 18%** | Yes | Effective-dated per HSN (Sep 2025 GST reforms moved life-saving drugs to 0% & most general medicines/devices to 5%) | HSN 3004 etc. |
| **Cosmetic / Aesthetic Procedures** | **18% GST** | Yes | Non-therapeutic procedures (e.g., cosmetic hair/skin) unless reconstructive | SAC 9997/9993 |

- **Effective-Dated Tax & TDS Engine:** All GST slabs (per HSN/SAC), individual health insurance exemptions (0% post-Sep 2025), and TDS Sec 194J rates MUST be stored with `effective_from` / `effective_to` dates—never hardcoded.
- **Clinical Discharge vs. Billing Closure Separation:** Clinical discharge summary sign-off (`CLINICALLY_DISCHARGED`) operates independently of financial settlement (`BILL_SETTLED` / `TPA_PENDING`), preventing clinical handover delays while billing/TPA clearance governs gate-pass/bed release per hospital policy.
- **Edge Case — Bed Upgrade Mid-Stay:** If a patient moves from a ₹3,500 ward (Day 1–2) to a ₹6,500 deluxe room (Day 3–4), GST 5% applies **only to Day 3–4 room rent line items**.
- **Edge Case — Package Split:** IPD surgical/maternity packages must internally unbundle room-rent component if non-ICU room exceeds ₹5,000/day, or flag taxable room value clearly on the GST tax invoice.

## 3. TPA, Corporate & NHCX Cashless Claims Workflow

```mermaid
sequenceDiagram
  participant Desk as Billing/TPA Desk
  participant HMS as Clinic HMS
  participant NHCX as ABDM NHCX Switch
  participant Payer as Insurer / TPA
  Desk->>HMS: Create Admission + ABHA + Policy Lookup
  HMS->>NHCX: Send FHIR R4 Pre-Auth Bundle + Estimate
  NHCX->>Payer: Route Structured Pre-Auth
  Payer-->>NHCX: Query (Additional Clinical Notes)
  NHCX-->>HMS: Push Query Alert to Doctor/TPA Desk
  Desk->>NHCX: Submit Query Response / Enhancement
  Payer-->>NHCX: Pre-Auth Approved (Approved Cap + Co-pay)
  Desk->>NHCX: Discharge -> Final Bill + FHIR Discharge Summary
  Payer-->>HMS: Settlement / Remittance Advice (Net Paid - Deductions - TDS)
```

- **Dual Mode Support:** Native **NHCX (FHIR R4)** gateway integration + structured PDF/CSV claim packet generator for legacy TPAs/corporate panels & PM-JAY/CGHS/ECHS.
- **Deduction & AR Tracking:** Tracks `Claimed Amount`, `Approved Amount`, `Non-Medical / Co-pay (Patient Payable)`, `Disallowed / Deduction Reason`, `TDS Deducted (Sec 194J)`, and `Net Received` with 30/60/90-day aging.

## 4. Doctor Payouts & TallyPrime XML/JSON Export

| Accounting Flow | Sync Strategy to TallyPrime | Key Mapping Rules |
|---|---|---|
| **Walk-in OPD & Retail Pharmacy** | **Consolidated Daily Summary Vouchers** | Prevents ledger bloat; splits by Payment Mode + Cost Center + Exempt vs. 5%/12%/18% GST Sales ledgers |
| **IPD, TPA, Corporate & Govt Panels** | **Granular Bill-by-Bill Vouchers** | Maps to named `Sundry Debtors` (TPA/Corporate) with invoice ref, AR aging, & TDS receivable tracking |
| **Refunds & Credit Notes** | **Bi-directional / Delta Voucher Sync** | Post-settlement voids/refunds export as Credit Note vouchers referencing original `INV` number |
| **Doctor Revenue Share** | **Payable + TDS 194J Journal** | Splits gross fee (e.g., 60% Doctor / 40% Clinic), auto-calculates **10% TDS (Sec 194J)** on **base fee excluding separately shown GST** |
| **Pharmacy Stock / GSTR-1** | **HSN Summary + Purchase Vouchers** | Harmonized SKU UOM (`Strip` vs `Tab`), HSN, GST %, and batch valuation for GSTR-1 / GSTR-3B |
