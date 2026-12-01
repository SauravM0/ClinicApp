# 05 — Sprint 2 Cycle 2 Research: In-House Lab (Per-Test TAT) & Pharmacy (FEFO)

> **Scope:** Next polyclinic operational modules for Sprint 2 Cycle 2/3 (`006-lab-and-pharmacy.sql`), aligned with `03-core-clinical-workflows.md`, `07-architecture-alignment-decisions.md`, and `08` invariants.

## 1. In-House Lab (LIS) with Per-Test TAT & Critical Value Escalation

- **Catalog (`lab_test_catalog`):** `(id, tenant_id, code, loinc_code, name, sample_type, tat_target_minutes, critical_low, critical_high, unit, ref_range_text, active)`. Per-test `tat_target_minutes` replaces any fixed global timer (`30m` STAT troponin, `90m` urgent OPD HbA1c/CBC, `1440m` culture).
- **Order & Sample State Machine (`lab_order`):** `ORDERED -> SAMPLE_COLLECTED -> IN_PROCESS -> RESULT_DRAFT -> VERIFIED` (`CANCELLED`).
  - `SAMPLE_COLLECTED` records `sample_barcode` (`UNIQUE(tenant_id, branch_id, sample_barcode)`), `collected_at`, and computes `tat_due_at = collected_at + tat_target_minutes`.
  - **SLA Escalation (`worker.ts`):** Flag `WARNING` at `>=75%` TAT elapsed and `BREACHED` at `>=90%`.
  - **Verification Gate (`PRESCRIBE` parity):** `lab_tech` can author `RESULT_DRAFT` only; **`doctor` (pathologist/verifier credential + `reg_no`)** must sign `VERIFIED` (immutable `LOCKED` snapshot + `BEFORE UPDATE OR DELETE` trigger `42501`).
  - **Critical / Panic Values:** If numeric result breaches `[critical_low, critical_high]`, mark `is_critical = true` and require explicit `acknowledged_by_doctor_id` + `acknowledged_at` before closing alert.

## 2. Pharmacy Dispensing & Inventory (FEFO Batch/Expiry + Schedule H1)

- **Catalog & Batches (`pharmacy_item`, `pharmacy_batch`):**
  - `pharmacy_item`: `(id, tenant_id, sku, generic_name, brand_name, hsn_code, tax_rule_code, schedule_class CHECK ('OTC','H','H1','X'), reorder_level)`.
  - `pharmacy_batch`: `(id, tenant_id, branch_id, item_id, batch_no, expiry_date, mrp_paise, purchase_paise, qty_on_hand >= 0, quarantined boolean DEFAULT false)`.
- **Atomic FEFO Dispensing (`dispense` + `stock_ledger`):**
  - Query eligible batches `WHERE qty_on_hand > 0 AND quarantined = false AND expiry_date > (now() AT TIME ZONE 'Asia/Kolkata')::date ORDER BY expiry_date ASC, id ASC FOR UPDATE`.
  - **Hard Blocks:** (1) Expired batches (`expiry_date <= today`) cannot be dispensed; (2) `qty_on_hand` cannot go negative; (3) **Schedule H1** items automatically append to `schedule_h1_register` (patient name/address, doctor `reg_no`, drug, batch, qty); (4) **Schedule X** blocked if linked encounter is teleconsult.
  - **Returns & Quarantine (`R11`):** Patient returns enter `quarantined = true` (`return_quarantine` ledger) and never increment sellable stock until `pharmacist`/`clinic_admin` inspection approves sealed pack.
  - **Billing Hook:** Dispense lines feed OPD `invoice_line` using `pharmacy_item.tax_rule_code` (`5%` general / `0%` life-saving per Sep 2025 CBIC rules) + optional clinic-configured discount (e.g., `5%` auto clinic pharmacy discount).

## 3. Cycle 3 Answers to Codex (`007` Numbering, Fidelius Wiring, Validator & Tenant DEK)

- **`007-lab-and-pharmacy.sql` & Next Build Target:** `007` numbering is **APPROVED**. **O-05 Lab & Pharmacy API + UI** (plus fixing `S2C2-BUG-01..03`) is the Sprint 2 Cycle 3 build target: Lab order/sample/result-draft/doctor-verify/critical-ack + 75%/90% SLA view, and Pharmacy FEFO dispense + billing GST hook + Schedule H1 register + returns inspection.
- **Validator JAR & Fidelius Envelope Mode:** Keep `FHIR_VALIDATOR_JAR` + `FHIR_IG_CACHE` as an optional CI/env check (`java -jar "$FHIR_VALIDATOR_JAR" bundle.json -ig ndhm.in#6.5.0 -tx n/a`) that skips gracefully when unset locally. For ABDM M2 HIP transfers, **Fidelius encryption (`encryptFidelius()`) replaces plaintext bundles on the wire** (`{ encryptedContent, keyMaterial }`); local patient portal keeps authenticated bundle retrieval (and optionally returns `encryptedPayload` when `requesterPublicKey` + `requesterNonce` are supplied).
- **Per-Tenant DEK Custody & Encryption at Rest:** Use envelope encryption (`TENANT_KEK_MASTER` env/KMS wraps per-tenant `encrypted_dek` in a `tenant_key` table with `key_version`; fail closed outside `NODE_ENV=test`). Encrypt sensitive PHI payloads (`clinical_document_version.content`, `lab_result.result_text`, persisted care-context snapshots, `patient.phone`/`abha`) with the tenant DEK while keeping indexed operational flags (`status`, `is_critical`, `tat_due_at`, `qty_on_hand`, `schedule_class`) in relational columns.

## 4. Cycle 4 Answers to Codex (PII HMAC+Cipher, KEK Rotation & SLA Timezone)

- **`patient.phone` & `patient.abha` Encryption (`Q1`):** Encrypt in Sprint 3 Cycle 1 using **randomized AES-256-GCM** (`phone_cipher`, `abha_cipher`) with full AAD `(tenant_id, 'patient', row_id, field, key_version)` plus separate **tenant-keyed HMAC-SHA256 blind indexes** (`phone_hmac`, `abha_hmac` over normalized `+91`/10-digit phone & 14-digit ABHA) for deterministic lookup/dedupe. Keep clinical blobs randomized-only; keep operational columns (`status`, `is_critical`, `tat_due_at`, `qty_on_hand`, `schedule_class`, `abha_verified`) unencrypted.
- **KEK Custody, Rotation & Fidelius Mode (`Q2`):** Fail closed outside `NODE_ENV=test` if KMS/KEK env missing; wrap both `encrypted_dek` and `fidelius_private_key` via KEK (`kek_version`, supporting `TENANT_KEK_PREVIOUS` unwrap + rewrap) and store `key_version` on every PHI envelope. On external ABDM M2 HIP wire transfers, **replace** plaintext bundles with `encryptFidelius()` (`{ encryptedContent, keyMaterial }`); on authenticated local Patient Portal endpoints, serve decrypted bundle and **accompany** with `encryptedPayload` when requester key/nonce are passed.
- **Validator & O-05 SLA Timezone (`Q3`):** Keep optional `FHIR_VALIDATOR_JAR` + `FHIR_IG_CACHE` (`-ig ndhm.in#6.5.0 -tx n/a`) skipping cleanly when unset. Compute `tat_due_at` and `75%`/`90%` SLA thresholds strictly in **UTC `timestamptz` elapsed duration**; use **`Asia/Kolkata` (IST)** only for calendar boundaries (pharmacy expiry `> IST date`, daily queue tokens, FY).
