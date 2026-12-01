# 06 — Engineering edge cases and risk register

Date: 2026-11-29. Inputs: all P-01–P-06 handoffs. Owners below are proposed roles, not assigned people. All tests are required future implementation evidence, not executed application tests.

## Clinical and identity edge cases
| ID / priority | Trigger | Invariant / control | Failure recovery / acceptance test | Owner |
|---|---|---|---|---|
| R01 Critical | Duplicate patient, shared phone, spelling/DOB discrepancy | Phones nonunique; tenant-scoped verified ABHA uniqueness; human matching | Two profiles sharing phone remain separate; differing verified ABHAs cannot auto-merge | Clinical + backend |
| R02 Critical | Patient merge while bills/notes are written | Lock both patients in stable UUID order; canonical alias, no cycles; retain signed original identity/provenance | Concurrent edit resolves canonical ID or conflicts; reversible adjudication log; never cross-tenant merge | Backend |
| R03 Critical | Doctor switches mid-consultation | Expected visit version; new doctor accepts handover; authorship retained per draft/version | Old doctor stale sign fails; new doctor reviews before signing; originals unchanged | Clinical lead |
| R04 Critical | Same slot/bed booked concurrently | Database exclusion, not read-then-write; finite half-open ranges; short held allocations | 100 simultaneous requests yield one allocation and explicit 409s; expired hold release atomic | Backend |
| R05 High | Bed transfer, cleaning and discharge race | Admission/bed locks ordered; transfer closes/opens intervals atomically; cleaning blocks reuse | Patient never in two active beds; interrupted transfer rolls back; itemized room-time split conserved | IPD lead |
| R06 Critical | Critical lab value with disconnected browser | Durable critical alert + escalation/acknowledgement; result release credential gate | Kill browser/worker; alert survives; duplicate messages do not duplicate clinical acknowledgement | Lab lead |
| R07 High | Sample barcode mismatch/recollection | Patient/order/specimen mapping; quarantine unmatched input; preserve rejected sample | Analyzer replay deduped; wrong-patient result cannot sign | Lab + integration |
| R08 High | Unknown DOB, newborn, unknown patient, no ABHA | Local temporary UHID + age precision; identity reconciliation later | Registration/care works without ABHA/phone; no fabricated DOB or parent heights | Product + clinical |

Doctor handover command locks visit, validates both memberships/branch credentials, records from/to doctor, reason and accepted_at, increments version and emits queue event. Prescription renewal/amendment creates a new attestation; reassignment never changes signed_by on historical records.

## Pharmacy and billing edge cases
| ID / priority | Trigger | Invariant / control | Failure recovery / acceptance test | Owner |
|---|---|---|---|---|
| R09 Critical | Two counters dispense last batch quantity | Lock balances in stable order; conditional debit requires available >= qty; ledger + dispense atomic | Starting 5 units, two requests for 4: one succeeds, stock never negative | Pharmacy + backend |
| R10 Critical | FEFO selection crosses expiry midnight or recall | Recheck branch-local expiry and quarantine inside dispense transaction immediately before debit; statement-time clock | Batch valid at search but expired at commit is refused; recalled held stock released safely | Pharmacy |
| R11 High | Returned/partial pack or cross-branch transfer | Unit conversion explicit; quarantine returns; transfer has dispatch/in-transit/receipt ledger legs | Return never increases sellable stock without approval; lost transfer does not credit both sites | Pharmacy |
| R12 Critical | Partial refunds, duplicate clicks, two cashiers | Lock payment + invoice; reserve pending refund balance; immutable credit note; stable intent key | INR 1,000 captured: requests 700 + 500 cannot both reserve; failed refund releases reservation only after certainty | Billing + backend |
| R13 Critical | Gateway timeout after accepting refund | Keep UNKNOWN/PENDING; query provider by reference before retry | Restart worker after remote success; exactly one financial effect, eventual reconciled status | Integration |
| R14 High | Payment success after cancellation / events reordered | Monotonic state reducer, unique provider payment ID; canceled service does not erase money | Late payment becomes unapplied credit/refund review; old failed event cannot undo captured | Finance |
| R15 High | Split payment, advance, overpayment, TPA deductions | Allocations bounded; unapplied credit explicit; payer settlement distinct from patient debt | Cash+UPI reconciles; fee/TDS/denial cannot silently mark patient debt settled | Finance |
| R16 High | Fiscal rollover, concurrent finalization, backdating | Locked branch/year/type counter, unique final number; timezone-derived year; audit date overrides | Simultaneous finalizations unique; repeated request returns same invoice; no number reuse after void | Finance |
| R17 High | Package/room split and changing tax rules | Versioned allocation/tax snapshots, explicit exempt vs zero-rated distinction, paise rounding policy | Partial day/transfer/credit-note test totals reconcile; no tax recomputation of signed historical invoice | Tax reviewer |

Expiry policy must define manufacturer month/year precision and end-of-validity time; never guess it from UI text. Stock locks solve concurrency, but physical emergency dispensing during total outage requires a separately approved paper workflow and reconciliation; the app must not imply real-time certainty then.

Refund example: captured 100,000 paise; reserve 30,000 → available refundable 70,000; duplicate key returns existing intent. Provider confirmation changes pending reservation to successful refund without increasing total reserved+refunded. A timeout keeps the reservation. Crediting an unpaid line creates no cash refund. Prior partial credits bound quantities and original tax amounts independently from payment balance.

## Offline, access and infrastructure edge cases
| ID / priority | Trigger | Invariant / control | Failure recovery / acceptance test | Owner |
|---|---|---|---|---|
| R18 Critical | Two offline clinicians edit same note | Base version conflict; never last-write-wins; signed snapshots immutable | Both drafts retained for authorized review; stale draft cannot replace signature | Clinical + frontend |
| R19 High | Offline replay after role removal or merge | Reauthenticate and resolve canonical identity; unique operation/hash | Removed staff operation rejected safely; unsynced PHI is not displayed to another login | Security |
| R20 High | Browser quota eviction / lost device | Explicit unsynced indicator, minimum cache and expiry; server receipt confirmation | Simulate eviction; report unsynced data-loss risk honestly; device revocation gates next sync | Frontend |
| R21 Critical | Pooled connection leaks tenant setting | Transaction-local scope on same connection; FORCE RLS; no default tenant | Alternate tenants on one connection; absent scope returns nothing; cache/object/SSE tested too | Security + backend |
| R22 Critical | Break-glass abused / platform admin snoops | No cross-tenant bypass, narrow read grant, reason + alert + expiry | 4h expiry and revocation; attempted prescribing denied; reviewer sees access trail | Security |
| R23 High | Consent revoked while message/exchange queued | Current purpose-specific consent checked at dispatch/retry | Revocation before dispatch suppresses send; already delivered PDF cannot be revoked | Privacy + integration |
| R24 Critical | DB outage or audit archive unavailable | Critical mutation requires DB audit; archive backlog bounded/alerted | Crash after commit before ACK replays safely; privileged tampering detected by external digest | Operations |
| R25 Critical | Regional failover with old primary alive | Fence old writer, controlled promotion, scoped reconnect | Network partition never produces two writable ledgers; provider intents reconciled | Operations |
| R26 High | Duplicate physical print after bridge crash | Job IDs, explicit unknown status, user-authorized reprint marking | Crash after spool: UI does not assert failure or auto-print indefinitely | Integration |
| R27 High | Legal hold conflicts with erasure or retention expiry | Explicit authority-based holds; deny ordinary delete; controlled deletion workflow | Held attachment survives purge/partition cleanup; released eligible data erased including restored copies | Privacy |
| R28 High | Tier disabled while lab/refund still pending | Historical access and mandatory completion/reconciliation preserved | Downgrade cannot strand money or hide signed results | Product + backend |

## Priority and release gates
Critical = potential patient harm, cross-tenant PHI exposure or unreconciled money; High = serious operational/legal disruption. Likelihood is unmeasured; all listed risks start OPEN. Accept residual risk only with named owner, evidence and review date in the implementation issue tracker.

| Gate | Evidence required | Blocking risks |
|---|---|---|
| Solo OPD MVP | Scope matrix; duplicate identity; appointment race; sign/addendum; payment replay; offline draft recovery; Hindi/Marathi PDF | R01–04, R08, R12–16, R18–23 |
| Polyclinic / lab / pharmacy | Barcode/critical alerts; FEFO/expiry/return concurrency; queue reconnect; device bridge hardening | R06–11, R26 |
| Hospital / multi-branch | Bed/transfer/MAR; package tax review; claim settlement; regional failover and retention holds | R05, R15, R17, R24–25, R27–28 |
| Every release | Authorization regression, migration compatibility, dependency review, restore evidence freshness | All affected risks |

## Product decisions to resolve
- Confirm outpatient offline-only scope versus a separately funded clinic edge mode; no implicit offline dispensing/bed booking.
- Approve doctor-handover acceptance, patient merge/reversal governance and unknown-patient workflow.
- Validate per-test TAT instead of universal 90-minute timers, escalation owners, and missing parent-height handling.
- Confirm whether administrative medicine-return settlement may delay financial closure without blocking clinically authorized emergency discharge; model clinical discharge and billing closure separately.
- Obtain effective-dated tax/retention policies and signed-off jurisdiction applicability; architecture does not validate handoff rate assertions.

Technical bases: [PostgreSQL explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html), [range exclusion](https://www.postgresql.org/docs/current/rangetypes.html), [Razorpay webhook validation](https://razorpay.com/docs/webhooks/validate-test). Scenarios and thresholds are proposed engineering tests.
