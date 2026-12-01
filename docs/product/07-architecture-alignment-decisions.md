# 07 — Architecture Alignment Decisions (Product Sign-Offs)

> **Purpose:** Resolves open product/domain decisions raised in Codex's architecture specifications (`docs/architecture/00`–`06`) so schema, API, security, and ops teams can implement without ambiguity.

## 1. Offline Boundary, Device Policy & Downtime Reconciliation

| Policy Area | Approved Product Rule | Rejected / Out-of-Scope |
|---|---|---|
| **Enrolled Devices** | Offline PHI draft cache permitted **only on clinic-enrolled workstations/tablets** (MDM/device-bound key). **Disabled** on personal phones, kiosks, or unmanaged shared browsers | Never store PHI in Service Worker URL caches or unencrypted `localStorage` |
| **Lease & TTL** | **8-hour offline access lease** (per shift) + **24-hour draft retention ceiling**; reconnect requires re-authentication & version check | Never allow stale multi-day offline queues or silent last-write-wins on clinical facts |
| **Permitted Offline** | Patient demographic drafts, vital observations, unsigned RMO/Doctor encounter notes, unconfirmed booking requests | Final Rx/report sign-off, pharmacy batch deduction, bed allocation, finalized GST invoices, refunds, payment-success claims |
| **Emergency Paper Downtime** | Support **Retrospective Entry Mode** (`is_retrospective = true`, dual timestamps `occurred_at` vs `entered_at`, paper slip ref #) with mandatory Doctor/Admin reconciliation review | Never backdate immutable audit timestamps |

## 2. Identity, Numbering Formats, Cross-Branch Care & Packages

- **UHID Format (Tenant-Wide):** `<TENANT_SHORT>-<YY>-<7-DIGIT-SEQ>` (e.g., `SPD-26-0001428`). Unknown/emergency/newborn patients receive a `TMP-<BRANCH>-<SEQ>` UHID until Reception/Admin executes human-reviewed merge (`merged_into_id`). **Never** auto-merge solely on phone number.
- **DOB & Pediatric Parent Heights:** Support `dob_precision` (`EXACT | MONTH_YEAR | ESTIMATED_YEAR`). For `<18y` vitals, parent heights accept `UNAVAILABLE` / `DECLINED` reason codes so pediatric care is **never blocked**.
- **Fiscal Invoice & Credit Note Formats (Per Branch + FY):** `INV/<BRANCH_CODE>/<FY>/<6-DIGIT-SEQ>` and `CN/<BRANCH_CODE>/<FY>/<6-DIGIT-SEQ>` (FY = Apr–Mar, e.g., `2627`).
- **Cross-Branch Clinical Visibility:** Default is **branch-scoped**. Cross-branch read within the same `tenant_id` is unlocked **only when**:
  1. Patient checks in / books at the target branch (active care relationship), OR
  2. Authorized `doctor` / `nurse` invokes `BREAK_GLASS` emergency (4-hour lease, mandatory reason, instant `clinic_admin` alert + audit log).
- **Package Component Allocation:** Every health/surgical package stores explicit `component_allocations[]` (`item_type`, `allocated_amount_paise`, `sac_hsn`, `tax_category`) so IPD non-ICU rooms `> ₹5,000/day` and retail consumables split GST cleanly at invoice generation.

## 3. External Providers, Hardware & Lab TAT Decisions

| Integration | Approved Ownership & Baseline Standard | Operational Guardrail |
|---|---|---|
| **WhatsApp Business (WABA)** | **Clinic-owned WABA** per `tenant_id` (Platform acts as Tech Provider / Cloud API adapter) | Default = neutral reminder + **authenticated portal link** (zero diagnosis in template). Direct WhatsApp PDF delivery ONLY with explicit `consent_event` noting download/forwarding cannot be revoked |
| **Payment Gateways** | **Clinic-owned Merchant Account** on **Razorpay** (primary) + **PhonePe PG** (adapter) | Server-created orders/QRs only; manual UTR / screenshots stay `PENDING_RECONCILIATION` until webhook/bank settlement truth |
| **Printers (India Tier-1)** | Thermal **ESC/POS** 80mm (`Epson TM-T82/T88`, `TVS-E RP3200/RP3160` USB/LAN) + A4 PDF | Executed via **local Windows 10/11 or Linux print spool bridge**; no browser-direct hardware control |
| **Lab Analyzers (LIS)** | **ASTM E1381/E1394** & **HL7 v2.x** over RS-232/TCP (`Sysmex XP/XN`, `Mindray BC/BS`, `Erba Chem/H360`) | Outbound **Windows 10/11 LIS bridge** pushes signed TLS payloads; unmatched barcodes quarantine |
| **Per-Test Lab TAT & Escalation** | Configurable `tat_target_minutes` per test/panel (default `90m` urgent OPD, `30m` STAT, `1440m` culture) | Amber alert at `75%` TAT, red escalation at `90%`; panic/critical values require explicit Doctor/Ward acknowledgment |

## 4. Commercial Mix, Storage & SLA Sizing Baseline (For Infra Budgeting)

| Segment Mix (Target) | Daily Volume / Clinic | Storage Growth / Clinic / Mo | Target SaaS Price (INR/mo) | HA & Support Expectation |
|---|---|---|---|---|
| **70% Solo / Small OPD** | 15–40 OPD visits | 150–300 MB (Rx PDFs + scans) | ₹999 – ₹1,999 | Shared multi-tenant India region; business-hours support |
| **25% Polyclinic** | 60–200 OPD + Lab/Pharma | 1–3 GB (reports + barcodes) | ₹4,999 – ₹9,999 | Managed HA DB; WhatsApp/AI/SMS billed pass-through |
| **5% Hospital (20–150 Beds)** | 150–400 OPD + IPD/TPA | 5–15 GB (DICOM links, TPA PDFs) | ₹15,000 – ₹35,000+ | Managed HA + automated failover + funded on-call SLA |

> **Pilot Hosting Note:** Single-node VPS/Coolify is approved **only for non-PHI sandbox or explicit pilot clinics** with disclosed RTO/RPO; production PHI multi-clinic tiers require India-region Managed PostgreSQL (`Mumbai`/`Hyderabad`/`Delhi`).
