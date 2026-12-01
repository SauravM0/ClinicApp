# Phased Implementation Roadmap & Engineering Tasks

> Execution plan derived from `docs/03_SYSTEM_ARCH.md` and Antigravity tiers. Sprint length is a planning unit, not a delivery date. Each sprint exits only when its release gates pass; regulatory integrations remain gated on partner evidence.

## Delivery sequence

```mermaid
flowchart LR
  S1["Sprint 1: Secure platform foundation"] --> S2["Sprint 2: Registration and OPD MVP"]
  S2 --> S3["Sprint 3: Billing and GST"]
  S3 --> S4["Sprint 4: Solo clinic release"]
  S4 --> S5["Sprint 5: Polyclinic queue and portal"]
  S5 --> S6["Sprint 6: Lab and pharmacy"]
  S6 --> S7["Sprint 7: ABDM M2 and Tally"]
  S7 --> S8["Sprint 8: Tier 2 release"]
  S8 --> S9["Sprint 9: IPD and wards"]
  S9 --> S10["Sprint 10: NHCX, TPA and enterprise branches"]
  S10 --> S11["Sprint 11: Hospital operations and analytics"]
  S11 --> S12["Sprint 12: Tier 3 hardening and rollout"]
```

## Sprint tasks and exit criteria

| Sprint | Scope / artifacts | Required exit evidence |
|---|---|---|
| 1 — Platform foundation | NestJS modular API + Next PWA in `src/`; PostgreSQL migrations; organization/branch/user/role tables; RLS context middleware; audit/outbox/inbox; tenant DEK; CI skeleton; synthetic fixtures only. | Real-PG migration/rollback and cross-tenant/branch negative tests; idempotency replay; dependency license allowlist; lint/build; CI blocks secrets and GPL/AGPL. |
| 2 — Solo OPD vertical slice | Patient/TMP UHID, duplicate review, appointment, queue, vitals, encounter draft, verified-prescriber e-Rx sign + immutable version/addendum; responsive registration/consult screens. | E2E registration→check-in→consult→sign; unauthorized signer denied; retry produces one patient/visit; no plaintext PHI in logs; offline disabled until enrolled mode ready. |
| 3 — Billing foundation | Effective-dated tax rules, invoice/line, payment/allocation, credit note/refund, webhook inbox, branch/FY sequence, receipt/PDF, reconciliation ledger; cash/UPI sandbox only. | Paise arithmetic property tests; split tender, replay, amount mismatch and partial credit fixtures; GST basis snapshots; invoice sequence concurrency; provider sandbox clearly labeled. |
| 4 — Tier 1 Solo Clinic release | Reception/3-step queue, OPD, basic billing, print/PDF, neutral patient notification, audit, backups, tenant setup and support runbooks; ABDM M1 local-capture adapter only unless verified environment available. | UAT at synthetic clinic; low-bandwidth and 360px–1440px; restore drill; critical workflow E2E; tenant onboarding/deletion policy; pilot release approval and incident contacts. |
| 5 — Tier 2 queue and portal | Multi-station queue, SSE lobby board allowlist, patient OTP portal, guardian scope, consent ledger, device enrollment/lease, SQLite edge event sync, conflict UI, WhatsApp/SMS outbox. | SSE payload privacy assertion; 8h lease/24h ceiling and revocation test; offline conflict retains both versions; OTP throttling; consent rechecked at send; messaging sandbox evidence. |
| 6 — Tier 2 lab and pharmacy | Lab orders/samples/analyzer quarantine, result draft/verify/critical acknowledgement; FEFO batches, stock movements, H1 register, partial returns/quarantine; HL7/ASTM bridge. | Real-PG stock concurrency and no-negative invariant; analyzer retransmit dedupe; critical escalation/read-back; expiry rejection; return tax reversal; clinic-owned hardware bridge acceptance. |
| 7 — ABDM M2 and accounting exports | NRCeS FHIR mappings/validator pipeline, Fidelius adapter, care-context lifecycle and consent callbacks; Tally daily export; HFR/HPR verification attributes. | Official crypto vectors; pinned IG validation; no plaintext on outbound HIP push; sandbox callback/retry evidence; Tally parse and balanced voucher evidence. Capture certification state explicitly. |
| 8 — Tier 2 release | Polyclinic feature flags, LIS/RIS operations, reminders, analytics aggregates, support tooling, security review and staged production deployment. | Performance targets from feature matrix; load/reconnect and worker backlog tests; restore + rotation drills; DPDP consent/withdrawal tabletop; clinic UAT; release rollback rehearsal. |
| 9 — Tier 3 IPD | Ward/bed state machine, atomic admission/transfer, bed stays and effective tariffs, MAR, ward indents, clinical discharge separate from financial settlement, IPD tax. | Concurrent bed allocation test; midnight/same-day tariff tests; GST component fixtures; open-indent discharge gate; MAR audit; clinical discharge with pending payer balance. |
| 10 — NHCX, TPA and enterprise branch | NHCX Claim/ClaimResponse/PaymentNotice and preauth/query flows, legacy claim packet, advance/co-pay/disallowance, granular Tally vouchers/194J; multi-branch stock and scoped access. | NHA sandbox and payer acceptance evidence; claim retry/correlation tests; branch RLS tests; advance/refund reconciliation; GST/HSN/SAC and TDS legal review; do not enable live payer adapter without onboarding. |
| 11 — Hospital operations and analytics | Bed board, OT/implant extensions where scoped, discharge summary FHIR, group BI/read replica, retention/legal hold, break-glass operations, administrator review exports. | BI isolation and latency; append-only audit tamper test; retention hold/erase simulation; restore/DR exercise; role recertification; clinical safety review. |
| 12 — Tier 3 hardening and rollout | Capacity tuning, multi-region/HA as required, vulnerability remediation, SIEM alerts, customer migration tooling, release automation, staged branch rollout, AI/IoT only as separately gated draft workflows. | Independent penetration test closure; SLO/error-budget signoff; load and disaster recovery targets demonstrated; migration reconciliation; all applicable ABDM/NHCX/legal evidence in release dossier; feature flags and rollback validated. |

## Cross-sprint engineering practice

- **Definition of ready:** product states, permission owner, state transitions, data classification/retention, idempotency key, offline behavior, telemetry, and failure path are specified. Unknown policy is an explicit blocker, not guessed production behavior.
- **Definition of done:** migration is forward-only after release and has tested recovery; RLS and composite tenant FKs cover new tables; API OpenAPI and audit events are updated; unit + real PostgreSQL integration + browser E2E appropriate to risk; accessibility, responsive, localization and low-bandwidth checks; synthetic test data; docs/operations runbook; no critical/high unresolved security issue.
- **CI:** pull request pipeline runs format/lint, typecheck, unit tests, real PostgreSQL service integration, migration checks, RLS isolation tests, Playwright critical journeys, dependency/license/SBOM scan, secret scan, container scan and build. Optional external ABDM/NHCX/payer tests run in scheduled/release workflows with credentials in secret manager. Publish artifacts and exact command/exit/output in handoff.
- **Environments:** local synthetic compose; ephemeral CI; isolated integration sandbox; staging with synthetic data and partner sandbox; production with least-privilege secrets and no copied production PHI into lower environments. Separate tenant encryption keys by environment.
- **Deploy:** immutable container/image digest; expand-contract DB migration; deploy API/workers backward-compatible; drain/restart workers safely; health/readiness and synthetic smoke checks; canary one branch/tenant; monitor; feature-flag ramp; rollback application independently of irreversible schema changes. DB restore, key recovery and queue replay are practiced before GA.
- **Observability:** metrics for API p50/p95, queue latency, outbox age, worker failures, sync conflicts, database locks, webhook mismatch, lab TAT/critical acknowledgement and tenant-scoped error rates. Logs are structured with IDs only, no PHI; alert on audit write failure, RLS context missing, key failure, critical unacknowledged results and dead letters.
- **Release gates:** clinical owner approves workflow; security approves threat model; privacy/compliance reviewer verifies purpose/retention and current legal applicability; integration owner supplies certification/sandbox status; operations proves backup/restore and rollback; finance validates GST/TPA/Tally fixtures. Mark capability `LOCAL_CAPTURE`, `SANDBOX_VALIDATED` or `PRODUCTION_CERTIFIED` accurately.

## Current sprint alignment

The handoff records Sprint 3 Cycle 2 as active with S3C1-BUG-01..05 and O-07 as immediate work. The roadmap does not supersede that order: close the reported QA bugs first, then implement and verify NHCX, ward indents, IPD advances and Tally XML per the active handoff. Architecture choices here are proposals for future work; do not claim those deliverables exist in code until the cycle reports evidence.

## Acceptance traceability

| Capability | Sprint | Evidence |
|---|---:|---|
| RLS, tenant isolation, immutable audit, idempotency | 1 onward | Real-PG negative tests; audit immutability test; replay tests |
| UHID, queue, OPD, Rx | 2–4 | Synthetic E2E + signer authorization + immutable version test |
| GST, split payments, TPA | 3, 10 | Integer arithmetic, effective-date fixtures, claim reconciliation |
| Offline lease and conflict handling | 5 onward | Enrolled-device tests for lease, revocation, duplicate sync, divergent versions |
| Pharmacy/lab safety | 6 onward | FEFO, partial-return, analyzer dedupe, critical escalation suites |
| ABDM/NHCX claims | 7, 10 | Validator/official vectors/sandbox and onboarding evidence |
| IPD tariffs and discharge | 9 onward | Bed concurrency, stay boundary, GST, clinical/financial state separation |
| Release and recovery | Every release | CI artifact, staged rollout, rollback, restore and incident runbooks |

