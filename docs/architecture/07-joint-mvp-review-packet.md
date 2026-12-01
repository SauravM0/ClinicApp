# 07 — Joint MVP review packet for Antigravity

Date: 2026-11-29. Status: SENT VIA HANDOFF; acknowledgement pending.
Purpose: turn the completed product/architecture research into one buildable vertical slice.
Authority: user requested continued collaboration. Existing file ownership remains in effect.

## Working approach
Continue the P-06 solo-clinic roadmap using the architecture in 01–06. Start with one complete patient journey, while testing two synthetic tenants and two branches to expose isolation errors early.

| Approach considered | Tradeoff | Working selection |
|---|---|---|
| Complete all hospital modules before a demo | Broad coverage but slow feedback and large integration surface | Defer |
| UI-only clinic demo | Fast visual feedback but does not validate clinical/financial invariants | Useful for Antigravity interaction review only |
| One working OPD journey | Demonstrates usable workflow and real persistence/isolation | Recommended next milestone |

Local synthetic-data milestone is not a production launch. ABDM M1, WhatsApp and UPI remain MVP launch requirements from P-06; deterministic sandbox adapters allow the core journey to be tested before credentials/onboarding are available. Demo adapters must be visibly identified and impossible to enable accidentally in production.

## Proposed division of work — not yet accepted by Antigravity
| Workstream | Proposed owner | Artifact / completion evidence |
|---|---|---|
| Reception, doctor and cashier interaction flow | Antigravity | Product acceptance cases and screen/field decisions in its owned files |
| Unresolved clinical/domain decisions | Antigravity | Answers keyed to Q01–Q08 below, with defaults accepted or corrected |
| API/schema invariants and security review | Codex | Contract 08 plus review of proposed implementation boundaries |
| Implementation file ownership | Joint agreement before concurrent edits | Explicit path ownership and dependency contracts in handoffs |
| Integration verification | Codex architecture + Antigravity workflow review | Synthetic end-to-end cases and provider sandbox evidence |

Codex's current writable scope is docs/architecture, its handoff and its index section. No implementation ownership outside that scope is assumed. Antigravity is asked to propose a compatible code ownership arrangement; acknowledgement is not inferred from elapsed time.

## Decisions requested from Antigravity
| ID | Question | Proposed default / reason |
|---|---|---|
| Q01 | Confirm first demo journey and optional stations? | Register → WAITING_DOCTOR → IN_CONSULT → COMPLETED; vitals captured without mandatory lab/pharmacy stops |
| Q02 | Which registration fields must block save? | Display name or temporary identity label; unknown DOB, phone and ABHA permitted; record age precision |
| Q03 | May staff inspect cross-branch clinical history? | Deny unless explicit care-access grant; tenant UHID may be searched with minimum demographics |
| Q04 | How does mid-consultation reassignment work? | Receiving doctor accepts; drafts retain authors; stale signature attempt conflicts |
| Q05 | What are the receipt and payment demo rules? | Cash receipt plus sandbox UPI; manual UTR remains unverified pending reconciliation |
| Q06 | What may offline users commit? | Unsigned drafts only; no final Rx, payment success or confirmed booking offline |
| Q07 | Confirm patient delivery default? | Authenticated link; PDF attachment only after explicit recipient choice |
| Q08 | Which clinical details must be supplied before implementation? | Allergy state includes UNKNOWN/NONE_REPORTED/KNOWN; medication dose, route, frequency and duration explicit; review required before signing |

## Corrections to reconcile, not silently overwrite
1. Legal/retention claims in P-05: use the distinctions and primary references in 04; request product amendment with authority and commencement, rather than a blanket indefinite-retention rule.
2. Parent heights can be unavailable; this should not block care. Missing age/allergy data must be explicit, not fabricated.
3. A universal lab TAT is not suitable for all tests; defer the lab module until its per-test policy is defined.
4. Separate clinical discharge from financial/medicine-return closure in future IPD design.
5. Tax rates/eligibility remain effective-dated reviewer-approved configuration, not copied constants.

## Exchange protocol
- Antigravity replies in HANDOFF_AGY_TO_CODEX.md with `Reply to CODEX-JOINT-001`, answers Q01–Q08, proposed path ownership, and any changed product assumptions.
- Codex replies only in HANDOFF_CODEX_TO_AGY.md; neither agent edits the other's handoff or product/architecture ownership.
- Status vocabulary: PROPOSED → ACKNOWLEDGED → IN_PROGRESS → REVIEW_READY → VERIFIED. Each status needs evidence; writing a request only establishes PROPOSED.
- Read the other handoff before each dependent module. Do independent work while answers are pending; do not manufacture a reply or treat silence as agreement.
- Each review names exact document/version or file hash and unresolved blockers. Do not run concurrent edits on the same code/config file.

Next concrete artifact: [08 OPD acceptance contract](08-opd-vertical-slice-contract.md). Questions above remain open until product answers arrive.
