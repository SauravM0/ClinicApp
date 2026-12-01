# 02 — Cycle 2 Research: OPD Queue, e-Rx, Devanagari PDF & NRCeS Bundles

> **Scope:** Unblocks Sprint 1 Cycle 2 build (`08-opd-vertical-slice-contract.md` completion): Walk-in/Appointment Queue Tokens, Doctor Consultation Draft, Immutable Signed e-Rx (`en`/`hi`/`mr`), and NRCeS v6.5.0 Document Bundles.

## 1. Multilingual Devanagari (`en`/`hi`/`mr`) PDF Rendering (OPD-14)

| Option | License | Indic / Devanagari CTL Shaping | Verdict for Cycle 2 |
|---|---|---|---|
| **Playwright / Chromium HTML-to-PDF** + **Noto Sans Devanagari** | **Apache-2.0** (`playwright-core`) + **SIL OFL 1.1** (Noto font) | **Native HarfBuzz/Blink CTL:** Renders Marathi/Hindi matras, halants, and conjuncts (`्प`, `त्र`) accurately with zero broken glyphs | **APPROVED:** Reuse already-installed Chromium/Playwright worker + bundle `NotoSansDevanagari` (`OFL-1.1` in `src/licenses/`) |
| **PDFKit** (`pdfkit`) | MIT | Weak/broken complex Indic script shaping in `fontkit` without manual glyph shaping | **REJECTED for Rx PDFs:** Fails `OPD-14` Hindi/Marathi glyph fidelity |

## 2. Dependency License Audit Tooling (Apache 2.0 Gate)

- Use `license-checker-rseidelsohn` (MIT) or pure Node `package-lock.json` license scanner inside `src/scripts/check-licenses.mjs`.
- **Fail CI/script** if any production dependency carries `GPL*`, `AGPL*`, or missing/unknown license; record third-party `SIL OFL 1.1` (Noto fonts) & `MPL-2.0` exceptions (if any) in `src/licenses/README.md`.

## 3. NRCeS ABDM FHIR R4 IG (`v6.5.0`) — Cycle 2 Document Bundles

Every shared clinical document is a FHIR `Bundle` (`type: "document"`) with `entry[0]` = `Composition`:

| NRCeS Profile (`https://nrces.in/ndhm/fhir/r4/StructureDefinition/...`) | `Composition.type` / Mandatory Headers | Required Sections / Linked Resources |
|---|---|---|
| **`PrescriptionRecord`** | `status: final`, `subject` (`Patient`), `author` (`Practitioner` w/ HPR/Reg No.), `custodian` (`Organization`), `encounter` (`Encounter`) | **Medications** section → `MedicationRequest[]` (SNOMED `http://snomed.info/sct` + free-text fallback + `dosageInstruction` with route + `en`/`hi`/`mr` text) |
| **`OPConsultRecord`** | `type = SNOMED 371530004` (*Clinical consultation report*), `status`, `subject`, `date`, `author`, `custodian` | MustSupport sections mapped when present: Chief Complaints, Physical Exam / Observations, Assessment/Condition, Medications (`MedicationRequest`), Follow-up |

## 4. Cycle 2 Data & Workflow Rules (For `002-opd-queue-and-emr.sql`)

```mermaid
stateDiagram-v2
  [*] --> CHECKED_IN: Walk-in or Appointment Check-in (Branch Token Issued)
  CHECKED_IN --> WAITING_DOCTOR: Optional Vitals Recorded / Skipped
  WAITING_DOCTOR --> IN_CONSULT: Assigned Doctor Starts Consult
  IN_CONSULT --> COMPLETED: Signed Rx (or Clinical Sign-off)
  CHECKED_IN --> CANCELLED
  WAITING_DOCTOR --> NO_SHOW
```

1. **Visit & Token Decoupling:** Keep `appointment` exclusive slots (`EXCLUDE USING gist`) for booked times, and add `visit` (`id`, `tenant_id`, `branch_id`, `patient_id`, `appointment_id NULLABLE`, `doctor_id`, `service_date`, `token_no`, `state`, `version`) with `UNIQUE (tenant_id, branch_id, service_date, token_no)` so walk-in OPD bursts work seamlessly.
2. **Allergy & Clinical Safety (`08` Contract):** `allergy_status` enum `'UNKNOWN' | 'NONE_REPORTED' | 'KNOWN'` (`allergies` non-empty when `KNOWN`). `UNKNOWN` never renders as "No known allergies".
3. **Immutable Signed e-Rx & Addendums:**
   - `clinical_document` + `clinical_document_version` (`DRAFT` -> `LOCKED`).
   - Signing verifies `expected_version`, `reviewed_content_hash`, active `doctor` assignment + NMC/State Reg No., locks row, inserts `audit_event`, and enqueues PDF job (`outbox_event`) — **signing commits before PDF generation** (`OPD-10`).
   - Ordinary DB role `clinic_app` receives `SELECT, INSERT` ONLY on signed versions & addendums (`UPDATE`/`DELETE` denied with `42501`, verified in tests like `OPD-09`).
4. **Doctor Reassignment (`OPD-08`):** Reassigning `visit.doctor_id` increments `visit.version`; stale sign attempts from the previous doctor fail with `409 Conflict`.
