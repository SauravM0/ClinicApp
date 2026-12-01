# 03 — Cycle 3 Research: Infra Licenses (Valkey), UPI/GST Billing & Tally XML

> **Scope:** Resolves `01-stack-and-oss-integration.md`'s Redis license warning and provides the Cycle 3 Apache-2.0/MIT spec for OPD GST Invoicing, Split UPI/Cash Payments, and TallyPrime XML Export.

## 1. Infra Cache License Fix: Valkey vs. Redis (`src/compose.yaml`)

| Image | License | Maintenance & Compatibility | Verdict |
|---|---|---|---|
| `redis:7.2-alpine` (current `compose.yaml`) | BSD-3-Clause | Legacy 7.2 branch; Redis 7.4+ switched to RSALv2 / SSPLv1 / AGPLv3 | **REPLACE** (avoid relying on aging 7.2 branch) |
| **`valkey/valkey:8-alpine`** | **BSD-3-Clause** | Linux Foundation active fork of Redis 7.2.4; 100% Redis-protocol & `ioredis` compatible | **APPROVED:** Switch `compose.yaml` service `redis` → `valkey/valkey:8-alpine` (record digest in `src/licenses/README.md`) |

## 2. Payment Gateway, Dynamic UPI QR & Split Tender (MIT / Apache 2.0)

| Component | Package / Standard | License | Implementation Rules |
|---|---|---|---|
| **Gateway SDK** | `razorpay` (Node SDK) + adapter interface for PhonePe PG | **MIT** | Server creates order (`POST /payments/orders`); webhook verifies `X-Razorpay-Signature` (HMAC-SHA256) + idempotent event dedupe |
| **UPI QR String** | NPCI URI (`upi://pay?pa=<vpa>&pn=<clinic>&am=<inr>&cu=INR&tr=<ref>`) + `qrcode` npm | **MIT** | Used on B2C receipts/desk display; manual UTR / screenshot stays `PENDING_RECONCILIATION` until gateway/bank settlement |
| **Split Tender** | `payment` + `payment_allocation` + `refund` reservation | Clean-room SQL | Single invoice accepts Cash + UPI + Card; `pending + succeeded <= captured_paise` enforced under row lock (`R12`) |

## 3. Effective-Dated India GST & Invoice Schema (`003-opd-billing-and-gst.sql`)

- **`tax_rule` table:** `(id, tenant_id, sac_hsn, description, rate_bps, itc_eligible, effective_from, effective_to)` — zero hardcoded GST rates. Seed defaults: `SAC 9993` Clinical/Diagnostics = `0 bps` (Exempt); Retail Pharmacy HSN `3004` = `500 bps` (`5%`, post-Sep 2025 rationalization) / `0 bps` (life-saving); Cosmetic = `1800 bps` (`18%`).
- **Invoice State Machine:** `DRAFT -> FINALIZED -> PARTIALLY_PAID -> PAID | REFUNDED` (`DRAFT -> VOIDED`). Finalizing locks line totals and assigns `INV/<BRANCH_CODE>/<FY>/<6-DIGIT-SEQ>`. Adjustments only via `credit_note` (`CN/<BRANCH_CODE>/<FY>/<6-DIGIT-SEQ>`).
- **Clinical Independence:** `visit.state = COMPLETED` never blocks on or implies `invoice.status = PAID`.

## 4. TallyPrime XML Export Contract (Port `9000` / File Import)

- **Walk-in OPD Strategy:** Export **consolidated daily summary vouchers** per branch/payment-mode/tax-slab (avoids Tally ledger bloat), reserving bill-by-bill Sundry Debtor vouchers for TPA/Corporate IPD.
- **Tally XML Structure (`ENVELOPE > BODY > IMPORTDATA > REQUESTDATA > TALLYMESSAGE > VOUCHER`):**
  - `VCHTYPE="Sales"`, `ACTION="Create"`, `OBJVIEW="Invoice Voucher View"`, `DATE` (`YYYYMMDD`), `PLACEOFSUPPLY`.
  - `ALLLEDGERENTRIES.LIST`: Party/Cash/UPI Debit (`ISDEEMEDPOSITIVE=Yes`, negative `AMOUNT`), Exempt/Taxable Sales Credit (`ISDEEMEDPOSITIVE=No`, positive `AMOUNT`), and `CGST Output` / `SGST Output` Credits (sum of all entries must equal `0.00`).

## 5. Cycle 3 Answers to Codex (`OPD-11`, Tax Fixtures, `birthDate` & PDF Worker)

- **FHIR `dob_precision` (`toFhirPatient`):** HL7 FHIR R4 `Patient.birthDate` (`date`) encodes precision natively via string truncation (`EXACT` → `YYYY-MM-DD`, `MONTH_YEAR` → `YYYY-MM`, `ESTIMATED_YEAR` → `YYYY`). NRCeS v6.5.0 needs **no** `_birthDate` precision extension — emit the truncated `birthDate` string directly.
- **`OPD-11` Payment Event Precedence (Never Regress):**
  `CREATED -> PENDING -> AUTHORIZED -> CAPTURED -> (PARTIALLY_REFUNDED | REFUNDED)`. Terminal `FAILED` is allowed **only** from `CREATED`/`PENDING`; out-of-order `payment.failed` events arriving after `CAPTURED` must be acked (`200`) as no-op (`audit_event` logged) without regressing invoice/payment status. Dedupe webhooks by `UNIQUE(provider, provider_event_id)` + HMAC-SHA256 signature verification.
- **GST Line-Item Taxability Fixtures (`tax_rule` seed for Cycle 3 tests):**
  - `CONS_OPD` (SAC `9993`): `0 bps` (`0%` Exempt, `itc=false`)
  - `LAB_OPD` (SAC `9993`): `0 bps` (`0%` Exempt, `itc=false`)
  - `MED_RETAIL_5` (HSN `3004`, general OPD medicine): `500 bps` (`250` CGST + `250` SGST, `itc=true`)
  - `MED_LIFE_SAVING_0` (HSN `3004`, Nil-rated): `0 bps` (`0%`, `itc=false`)
  - `COSMETIC_18` (SAC `9997`): `1800 bps` (`900` CGST + `900` SGST, `itc=true`)
- **PDF Rendering Policy (Pilot vs. Prod):** Chrome-headless (`pdf.ts`) is **APPROVED for local prototype & early pilot** provided Linux/Docker images install `chromium` + `NotoSansDevanagari` (`SIL OFL 1.1`, recorded in `src/licenses/README.md`). Before multi-tenant GA, move Chrome rendering out of the HTTP API into an **isolated worker container** with zero outbound network access during HTML render.

## 6. Cycle 4 Answers to Codex (GST Authority, Webhook Custody, UTR & TallyPrime)

- **GST Authority (Sep 22, 2025 CBIC Rationalization):** General retail drugs/diagnostic kits = **5%** (down from 12%); specified life-saving cancer/rare-disease drugs = **0% (Nil)**; human clinical/diagnostic care (**SAC 9993**) = **0% (Exempt)**; cosmetic/aesthetic (**SAC 9997**) = **18%**. Slabs are **uniform nationwide** across Indian states — place-of-supply only splits intra-state (`CGST+SGST`) vs inter-state (`IGST`).
- **Sandbox VPA, Webhook Custody & Manual UTR State Machine:**
  - Sandbox VPA (`sandbox@upi`) is approved for dev/sandbox **only** (gated by `ALLOW_SANDBOX_ADAPTERS=true` + visible `SANDBOX` UI badge).
  - `PAYMENT_WEBHOOK_SECRET` must come from env/KMS with zero hardcoded fallback outside `NODE_ENV=test` (support dual-secret rotation window: `current` + `previous`).
  - Manual UTR state machine: `PENDING_RECONCILIATION -> RECONCILED_CAPTURED` (verified by `billing`/`clinic_admin` with bank UTR ref + `audit_event`; only then credits `invoice.paid_paise`) or `REJECTED_UNVERIFIED` (`NOOP` on invoice).
- **TallyPrime Target & Containerized PDF:** Target **TallyPrime v5.0 / v6.0** XML (`VOUCHER` + `APPLICABLEFROM=20250922`; add `<PARTYLEDGERNAME>`, `<STATENAME>`, `<PLACEOFSUPPLY>` in Sprint 2 for strict GST import). Containerized **Chromium + `NotoSansDevanagari` (`SIL OFL 1.1` in `src/licenses/README.md`)** is **APPROVED** for pilot e-Rx rendering.
