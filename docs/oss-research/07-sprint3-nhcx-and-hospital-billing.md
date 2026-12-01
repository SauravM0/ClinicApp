# 07 — Sprint 3 Cycle 2 Spec: NHCX Claims, IPD GST Split & Granular Tally XML

> **Scope:** Exact NRCeS NHCX FHIR R4 v6.5.0 contracts, IPD bed-stay GST + package unbundling (`billing.ts`/`tax_rule`), and granular TallyPrime IPD/TPA/194J XML extensions (`tally.ts`).

## 1. NRCeS NHCX FHIR R4 Profiles (`Bundle.type="collection"`, `+05:30` IST)

Canonical base: `https://nrces.in/ndhm/fhir/r4/StructureDefinition/` (`meta.profile` required on Bundle & every entry; `urn:uuid:` internal refs).

| Bundle / Resource Profile | Mandatory Elements (`1..1` / `1..*`) | Operational Notes |
|---|---|---|
| **`CoverageEligibilityRequest`** | `identifier`, `status`, `purpose` (`discovery\|validation\|benefits\|auth-requirements`), `patient`, `created`, `insurer` | Embedded in `CoverageEligibilityRequestBundle` |
| **`Claim`** | `identifier` (`1..*`), `status`, `type`, `use` (`preauthorization\|claim\|predetermination`), `patient`, `created`, `insurer`, `provider`, `priority`, `insurance` (`sequence`, `focal`, `coverage`), `item` (`1..*`) | Maps HFR (`provider`) + ABHA (`patient`) + itemized/package lines |
| **`ClaimResponse`** | `status`, `type`, `use`, `patient`, `created`, `insurer`, `request`, `outcome` (`queued\|complete\|error\|partial`), `disposition` | Adjudication via `item[].adjudication`, `total`, `communicationRequest` |
| **`PaymentNotice`** | `status`, `request`, `created`, `payment` (`PaymentReconciliation` w/ UTR), `recipient`, `amount` (`Money` INR) | Drives `tpa_claim_ledger` settlement + AR aging (`30/60/90d`) |

## 2. IPD Bed GST (`> ₹5,000/day` Non-ICU) & Package Unbundling

- **Seed `tax_rule` codes (`003` pattern — zero hardcoded GST):**
  - `IPD_ROOM_NON_ICU_EXEMPT` (`SAC 9993`, `0` bps, `itc=false`)
  - `IPD_ROOM_NON_ICU_5` (`SAC 9993`, `500` bps, `itc=false` — applies to **full** rent when non-ICU `daily_tariff_paise > 500_000`)
  - `IPD_ROOM_ICU` (`SAC 9993`, `0` bps regardless of tariff), `IPD_PHARMA_COMPOSITE` (`0` bps), `TDS_194J_PRO` (`1000` bps effective-dated rule)
- **Contract Extensions (`billing.ts`):**
  - `bedStays[]`: `{ ward_type, daily_tariff_paise, started_at, ended_at, billable_days }` → server resolves `IPD_ROOM_ICU` vs `>500_000` non-ICU `500` bps vs `0` bps; labs/consults/IPD drugs stay `0%`.
  - `packages[]` (`component_allocations[]`): `{ item_type: 'ROOM'|'OT'|'SURGEON'|'LAB'|'PHARMA_IPD'|'RETAIL_CONSUMABLE', allocated_amount_paise, sac_hsn, tax_rule_code }`; validate `SUM(allocated_amount_paise) === package_price_paise` and explode into `invoice_line` rows via `lineTotals()`.
  - Extend `invoice.status` (`PROVISIONAL`), `payment.method` (`TPA_CREDIT`, `ADVANCE`), and `tpa_claim_ledger` (`claimed_paise`, `approved_paise`, `copay_paise`, `disallowed_paise`, `tds_194j_paise`, `net_settled_paise`).

## 3. Granular TallyPrime XML Extensions (`src/apps/api/tally.ts`)

1. **IPD/TPA `Sales` Voucher (1 per finalized IPD/TPA bill):** `<VOUCHERNUMBER>`, `<PARTYLEDGERNAME>` (named TPA debtor), Debit TPA `Sundry Debtors` + Patient self-pay with `<BILLALLOCATIONS.LIST><BILLTYPE>New Ref</BILLTYPE>`, Credit `IPD Exempt Sales`, `IPD Taxable Room Rent @ 5.00%`, `CGST Output`, `SGST Output`.
2. **TPA Settlement `Receipt` Voucher:** Debit Bank (`netSettledPaise`) + `TDS Receivable Sec 194J` (`tds194jPaise`) + `TPA Disallowances` (if written off); Credit TPA `Sundry Debtors` (`<BILLTYPE>Agst Ref</BILLTYPE><NAME>${invoiceNo}</NAME>`).
3. **Doctor Sec 194J `Journal`:** `tds = Math.round((doctorShareBasePaise * tdsRateBps) / 10_000)` strictly on **base fee excl. GST**; Debit `Doctor Consultation Share Expense`; Credit `TDS Payable - Sec 194J` + `Dr. <Name> Payable` (assert `SUM(debits) === SUM(credits)`).
