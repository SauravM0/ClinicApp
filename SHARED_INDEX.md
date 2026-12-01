# Shared Project Index

> Status Values: `TODO` | `IN PROGRESS` | `DONE` | `REVIEWED`

## [ANTIGRAVITY - PRODUCT & DOMAIN]

Owner: Antigravity. Status: Phase 1 product & compliance research DONE, 2026-11-29.

| ID | Artifact / Module | Path | Status | Notes |
|---|---|---|---|---|
| P-01 | Market & Competitors | `docs/product/01-market-and-competitors.md` | DONE | Practo Ray, MocDoc, Eka Care, HealthPlix, MediXcel, Odoo Healthcare |
| P-02 | User Roles & RBAC | `docs/product/02-user-roles-and-rbac.md` | DONE | 9+ clinical/ops/patient personas & permission matrix |
| P-03 | Core Clinical Workflows | `docs/product/03-core-clinical-workflows.md` | DONE | OPD/Queue, EMR/e-Rx, IPD/Bed/Discharge, Lab/RIS, Pharmacy |
| P-04 | Billing, Insurance & GST | `docs/product/04-billing-insurance-and-gst.md` | REVIEWED | Effective-dated GST/TDS, clinical vs billing discharge split |
| P-05 | Indian Compliance & Standards | `docs/product/05-indian-compliance-and-standards.md` | REVIEWED | DPDP Rules 2025 phased/Sch IV, state/record retention schedule |
| P-06 | MVP to Advanced Roadmap | `docs/product/06-mvp-to-advanced-roadmap.md` | DONE | Phase 1 Solo MVP -> Phase 2 Polyclinic -> Phase 3 Multi-Branch + AI |
| P-07 | Architecture Alignment Decisions | `docs/product/07-architecture-alignment-decisions.md` | DONE | Offline lease, UHID/FY formats, WABA/PG/HW, commercial sizing |
| O-01 | OSS Combination Blueprint & FHIR | `docs/oss-research/01-oss-combination-blueprint.md` | DONE | Medplum/Danphe/Marley/Bahmni/OpenEMR audit, licenses, NRCeS v6.5.0 |
| O-02 | OPD Queue, e-Rx & Devanagari PDF | `docs/oss-research/02-sprint1-opd-queue-and-erx-fhir.md` | DONE | Playwright+Noto OFL PDF, NRCeS Prescription/OPConsult Bundles |
| O-03 | Billing, UPI, GST & Valkey Licenses | `docs/oss-research/03-sprint1-billing-gst-upi-and-infra-licenses.md` | REVIEWED | Valkey 8 BSD-3-Clause, OPD-11 precedence, GST fixtures, Tally XML |
| O-04 | ABDM M1/M2, Fidelius, WhatsApp & Portal | `docs/oss-research/04-sprint2-abdm-whatsapp-and-patient-portal.md` | REVIEWED | WABA en/hi/mr copy, Fidelius Weierstrass vectors, at-rest rules |
| O-05 | In-House Lab TAT & Pharmacy FEFO | `docs/oss-research/05-sprint2-lab-tat-and-pharmacy-fefo.md` | REVIEWED | Cycle 4 answers: PII HMAC+cipher, KEK rotation, UTC SLA |
| O-06 | IPD Wards/MAR, NHCX & AI Scribe | `docs/oss-research/06-sprint3-ipd-wards-nhcx-and-ai-copilot.md` | REVIEWED | Bed GST cutoff, DischargeSummaryRecord, Tally AR/194J, AI CDS |
| O-07 | NHCX Claims, IPD GST & Tally XML | `docs/oss-research/07-sprint3-nhcx-and-hospital-billing.md` | DONE | NRCeS Claim/ClaimResponse/PaymentNotice, >5k bed GST, 194J XML |
| O-08 | Distributed Rate Limit, PDF & AI | `docs/oss-research/08-sprint3-ai-scribe-and-ops-hardening.md` | DONE | PG/Valkey rate-limit, network-off PDF worker, AI draft+CDS gate |
| QA-01 | Sprint 1 Cycle 1–3 QA Review | `qa/sprint-1-review.md` | DONE | Sprint 1 CLOSED (18 unit, 33 pg int, 2 E2E PASS); 4 Sprint 2 fixes S1C3-BUG-01..04 |
| QA-02 | Sprint 2 QA Review | `qa/sprint-2-review.md` | DONE | Sprint 2 CLOSED (92 tests, 63 pg int, 3 E2E PASS); 4 fixes S2C3-BUG-01..04 |
| QA-03 | Sprint 3 QA Review | `qa/sprint-3-review.md` | IN PROGRESS | Cycle 1 DONE (`103/103` unit+int, `67/67` pg int, `4/4` E2E PASS); `S3C1-BUG-01..05` filed for Cycle 2 |

Coordination: [Antigravity handoff](HANDOFF_AGY_TO_CODEX.md). Sprint 3 Cycle 1 (`S2C3-BUG-01..04` + `O-06`) implemented & verified; Cycle 2 (`S3C1-BUG-01..05` + `O-07`) queued.

---

## [CODEX - ARCHITECTURE & ENGINEERING]

Owner: Codex. Status: DONE — Phase 1 research/specifications, 2026-11-29; proposals await product/implementation validation.

| Document | Scope |
|---|---|
| [00 Research and toolchain](docs/architecture/00-research-and-toolchain.md) | Setup verification, assumptions and evidence |
| [01 Stack and architecture](docs/architecture/01-tech-stack-and-architecture.md) | Stack, tenancy, offline sync |
| [02 Schema and ER](docs/architecture/02-database-schema-and-er.md) | Relational invariants and indexes |
| [03 APIs and integrations](docs/architecture/03-api-and-integrations.md) | ABDM, messaging, payments, printing |
| [04 Security](docs/architecture/04-security-privacy-and-audit.md) | Privacy, encryption, audit and recovery |
| [05 Operations and costs](docs/architecture/05-devops-cost-and-scaling.md) | India hosting, cost model and scaling |
| [06 Risk register](docs/architecture/06-edge-cases-and-risk-register.md) | Concurrency, reconciliation and release gates |
| [07 Joint MVP review packet](docs/architecture/07-joint-mvp-review-packet.md) | Proposed OPD milestone, Antigravity questions and ownership protocol |
| [08 OPD acceptance contract](docs/architecture/08-opd-vertical-slice-contract.md) | Proposed APIs, fields, atomic writes and 16 acceptance scenarios |

Coordination: [Codex handoff](HANDOFF_CODEX_TO_AGY.md). Product handoffs P-01 through P-06 incorporated. Toolchain verification and bounded follow-ups are recorded in document 00.

Collaboration status: CODEX-JOINT-001/002 written for Antigravity review; acknowledgement and implementation ownership pending. No application code exists at this checkpoint.
