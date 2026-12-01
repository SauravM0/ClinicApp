# 02 — User Roles & RBAC Matrix

> **Design Principle:** Dual authentication contexts (**Staff RBAC** vs. **Patient OTP/ABHA**), strict branch-level tenancy (`tenant_id`, `branch_id`), least privilege, and immutable signed clinical records.

## 1. Personas & Tenant Scope

| Role ID | Persona | Tenant / Branch Scope | Primary Workspace | Progressive Tier |
|---|---|---|---|---|
| `super_admin` | Platform / Group Owner | All tenants / All branches | SaaS Ops, Tenant Provisioning, Global Masters | Core / Chain |
| `clinic_admin` | Clinic / Hospital Admin | Org-wide or assigned branches | Command Center, Staff RBAC, Tariffs, DPDP/Audit, Tally | Core |
| `doctor` | Consultant / Treating RMP | Assigned branch(es) | Clinical Cockpit, EMR, e-Rx, IPD Rounds, Teleconsult | Core |
| `reception` | Front Desk / Registration | Single active branch | Calendar, Walk-in/ABHA Reg, Token Queue, Check-in | Core |
| `nurse` | OPD Vitals / IPD Ward Nurse | Single active branch / ward | Vitals Station, Triage, IPD MAR, Bed Nursing Notes | Polyclinic / IPD |
| `lab_tech` | Lab / Radiology Technician | Single active branch | LIS/RIS Worklist, Sample Barcodes, 90m TAT, Draft Results | Polyclinic / Hosp |
| `pharmacist` | Dispenser / Store Manager | Single active branch | e-Rx Queue, FEFO Batch Dispense, Stock/PO, POS | Polyclinic / Hosp |
| `billing` | Cashier / TPA & Billing Desk | Single active branch | OPD/IPD Invoices, Split Tender, Refunds, TPA/NHCX Desk | Core / Hosp |
| `patient` | Patient / Family Caregiver | Self + linked family profiles | Mobile Web Portal (`/patient/*`), Vault, Live Token, Pay | Core |
| *Optional Extensions* | `rmo`, `dietitian`, `educator` | Single active branch | Pre-assessment, Meal Plans, Device/GDM Checklists | Specialty Clinic |

> **Pathologist / Radiologist Sign-off:** Senior `doctor` (or `lab_verifier` sub-role with medical reg no.) must verify & digitally sign critical/final diagnostic reports; `lab_tech` can only draft/enter results.

## 2. Permission Matrix Across Core Modules

Legend: `C` Create, `R` Read, `U` Update, `D` Soft-Delete/Void, `S` Sign/Verify (locks record), `A` Approve/Override, `X` Export/Print, `-` None.

| Module / Resource | `super_admin` | `clinic_admin` | `doctor` | `reception` | `nurse` | `lab_tech` | `pharmacist` | `billing` | `patient` |
|---|---|---|---|---|---|---|---|---|---|
| **Org, Branches & Tariffs** | CRUDX | CRUX | R | R | R | R | R | R | - |
| **Users, Roles & RBAC** | CRUD | CRU | - | - | - | - | - | - | - |
| **Appointments & Queue** | R | CRUX | RU | CRUD | RU | R | R | R | CR(self) |
| **Patient Master & ABHA** | R | CRUX | RU | CRU | RU | R(min) | R(min) | R(bill) | RU(self) |
| **Vitals & Nursing / MAR** | - | R | CRU | - | CRUS | - | - | - | R(own) |
| **OPD EMR & Consult Notes** | - | R(audit)* | CRUS | - | R | - | - | - | R(signed) |
| **e-Prescription (`PRESCRIBE`)** | - | - | CRUS | - | R | - | R(disp) | - | R(signed) |
| **IPD Admission, Beds & OT** | R | CRUA | CRUS | CRU(adm) | CRU | - | R | RU(bed) | R(summary) |
| **Lab / Radiology Orders** | - | R | CRUS | C(walkin) | R | RU | - | R(bill) | R(signed) |
| **Lab / RIS Result Verification** | - | R | S(path/rad) | - | R | CRU(draft) | - | - | R(signed) |
| **Pharmacy Dispense & Stock** | R | RUAX | R(form) | - | R(ward) | - | CRUS | R | R(bill) |
| **Invoices, Split Pay & Refunds** | RX | RUAX | R(own) | CRU(opd) | - | - | CRU(pos) | CRUX | R(own) |
| **Discounts / Bill Voiding** | A | A | - | Cap<=5% | - | - | Cap<=5% | Cap<=10% | - |
| **TPA / NHCX Cashless Claims** | R | RUAX | R(clin) | - | - | - | - | CRUX | R(status) |
| **ABDM Consent & DPDP Logs** | RX | RUX | R(cons) | C(M1) | - | - | - | - | CRUA(self) |
| **Tally Export & Fin Reports** | RX | RX | R(payout) | - | - | - | R(stock) | RX | - |

*\*`clinic_admin` reading clinical EMR notes requires explicit audit reason (`auditSensitiveAccess`) unless the admin is also a credentialed `doctor`.*

## 3. Mandatory Access Control & Security Rules

```mermaid
flowchart TD
  Req[API Request] --> Auth{Auth Context}
  Auth -->|Staff JWT| Tenant[Verify tenant_id + branch_id]
  Auth -->|Patient OTP/ABHA| Scope[Scope to patient_id + linked family]
  Tenant --> Perm[Check RBAC Permission + Cap]
  Perm --> Sens{Sensitive Record? MLC / Psych / HIV / Sched X}
  Sens -->|Yes| Audit[Log auditSensitiveAccess + Reason]
  Sens -->|No| Exec[Execute Action]
  Audit --> Exec
```

1. **Prescribing Gate (`PRESCRIBE`):** Strictly restricted to verified `doctor` (valid NMC/State Medical Council Reg No. required for e-Rx & Telemedicine sign-off). `nurse`, `rmo` (unless registered RMP), `reception`, `pharmacist` can NEVER sign prescriptions.
2. **Immutability After Sign-Off:** Signed EMR notes, e-Rx, Discharge Summaries, and verified Lab Reports are locked (`status = LOCKED`). Post-sign edits create **append-only versioned addendums** (`parent_version_id`, `actor_id`, `reason`, `timestamp`).
3. **Break-Glass Emergency Access:** In IPD/ER emergencies, a `doctor` or `nurse` outside the assigned unit can invoke `BREAK_GLASS` with mandatory free-text reason; grants 4-hour read access and triggers an instant alert to `clinic_admin` + DPDP audit log.
4. **Discount & Refund Guardrails:** Role-tiered discount caps (e.g., Reception/Pharma ≤5%, Billing ≤10%, >10% or any post-settlement refund/void requires `clinic_admin` approval + OTP/2FA).
5. **Minimum Necessary Data Exposure:**
   - `lab_tech` and `pharmacist` see only clinical orders, allergies, age/weight/pregnancy flags—never full psychiatric/unrelated history.
   - `billing` sees billable codes/SAC/HSN and TPA clinical summaries required for claims—not raw sensitive clinical notes.
   - Lobby display (`/display/queue`) operates as a read-only unauthenticated/kiosk token feed exposing **only Token # + Masked Initials + Station** (zero full names, phone numbers, or diagnoses).
6. **Patient Family Switcher:** One primary mobile number (OTP/ABHA) can manage linked dependents (children `<18y` requiring Verifiable Parental Consent, elderly parents with explicit consent).
