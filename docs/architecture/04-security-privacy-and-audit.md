# 04 — Security, privacy, audit and recovery

Date: 2026-11-29. Proposed security baseline, not compliance certification. Inputs: P-02/P-05 handoff; legal interpretation requires qualified India/state-specific review before release.

## Threat model and controls
| Threat | Prevent / detect | Acceptance evidence |
|---|---|---|
| Tenant/branch IDOR | RLS + composite FKs + domain authorization; object/SSE/cache scope | Cross-scope negative test matrix |
| Stolen staff session | Secure HttpOnly SameSite cookies, short sessions, MFA for privileged roles, step-up signing/refunds | Revocation and branch-switch tests |
| Insider record snooping | Care-context permission, access reason, sensitive-read audit, anomaly alerts | Review access to unassigned patients |
| XSS / PHI leakage | CSP, output encoding, sanitized rich text, no PHI analytics, cache-control no-store | Security test and browser cache inspection |
| CSRF / injection | Anti-CSRF for cookie mutations, strict origin validation, parameterized SQL | Malicious origin and injection tests |
| Ransomware / admin compromise | Separate backup account/key roles, immutable archive, tested restore | Recovery drill and deletion-attempt evidence |
| Forged integration / SSRF | Signed callbacks, account mapping, egress allowlist, safe media fetching | Replay, metadata-IP and wrong-account tests |
| Device loss / offline cache | Enrollment, minimum cache, encrypted local drafts, access expiry | Lost-device/revocation exercise; offline limits disclosed |

## Authorization matrix
Every check combines tenant + branch + permission + record relationship + state + credential validity. Platform super_admin has no routine clinical access. Separate staff and patient auth audiences/issuers or strictly validated audience claims; use server revocation/version checks for material writes.

| Actor | Allowed baseline | Explicit restriction |
|---|---|---|
| Reception | Demographics, booking, queue, authorized receipts | No full clinical notes or signing |
| Nurse | Assigned vitals/MAR/care observations | No prescribing or final report sign-off |
| Verified doctor | Assigned care and clinical signature | Valid credential/specialty; cannot rewrite signed versions |
| Lab technician | Samples and draft results | Verified doctor with lab_verifier permission releases final report |
| Pharmacist | Signed Rx, dispensing, batch operations | Minimum necessary notes; no Rx alteration |
| Billing | Invoice/payment/refund request | No broad EMR access; approval limits server-enforced |
| Clinic administrator | Operations, user grants, approved refunds | Sensitive clinical access requires permission + reason, not reason alone |
| Patient / guardian | Own records and explicitly granted dependents | Shared phone/OTP alone does not authorize family-wide records |

P-02 discount limits are configurable policies: reception/pharmacy up to 5%, billing up to 10%, larger discounts/void/refund need clinic_admin approval. Record policy version, approver and before/after amounts; separate requester and approver for high-risk refunds where staffing permits. Break-glass: scoped patient/branch emergency read, reason, max 4h, immediate alert, review within one business day; it never authorizes cross-tenant access or signing. Lobby payload should default to token/station only; masked initials still disclose identity and require product privacy review.

## Encryption and secrets
- TLS 1.2 minimum, prefer 1.3; validate certificates to DB/cache/providers. Private DB network; no public administrative ports. HSTS after deployment verification.
- Managed disk/database/object/backup encryption with customer-controlled KMS keys where feasible. Envelope AEAD (e.g. AES-256-GCM) for names, phones, ABHA and clinical content; unique nonce, authenticated context `(tenant,table,row,field,key_version)` and protected wrapped data keys.
- Per-tenant data keys limit bulk exposure; KMS unwrap is permissioned and audited. Cache keys briefly in process memory; rotate wrapping keys and rewrap without silently losing old ciphertext access.
- Exact identifier lookup uses separate tenant-keyed HMAC over normalized value. Retain versioned dual indexes during rotation; test uniqueness across key versions. Never use plain SHA(phone) or deterministic encryption for broad search.
- Clinical metadata/codes remain potentially sensitive even when narrative is encrypted. Restrict DB operators, reporting pipelines and backups accordingly.
- Secrets in secret manager, CI identity via short-lived OIDC; no keys in browser/localStorage, repository or logs. Passwords use a vetted Argon2id implementation; OTPs hashed, short-lived, one-use and rate-limited.
- Application access controls still matter: field encryption does not protect data from a fully compromised authorized API. Document signing is authenticated clinical attestation; do not claim legally qualified digital signatures without an approved signing provider.

## DPDP readiness and legal-status distinction
The 2025 Rules commence in phases: Rules 1/2/17–21 initially, Rule 4 after one year, and Rules 3/5–16/22/23 after eighteen months. As of this research date, the latter phase is still future. Rule 7 specifies notification without delay and a detailed Board submission within 72 hours (subject to extension), not a 72-hour wait before first notice. Rule 6 includes security-log retention; Rule 8 also addresses processing-data/log retention. Rule 10 provides parental-verification mechanisms; applicability/exemptions require review. [Official Rules, pp. 24–27](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf)

Design for the full regime now. Maintain a legal-obligation register with instrument, section, applicability, commencement, owner, evidence and review date; verify the separate Act commencement notification and subsequent amendments before go-live. Do not present all 2023 Act obligations as already operational.

Proposed `consent_event` fields: tenant, patient, actor/guardian, purpose, data categories, recipients, action (GRANT/WITHDRAW/EXPIRE), notice version/hash, locale, evidence reference, collection channel/time, lawful basis, expiry and correlation ID. Keep clinical treatment, ABDM sharing, WhatsApp delivery, marketing and optional research purposes separate. Avoid blanket mandatory consent for unrelated processing.

- Present concise notices in selected language; store exact notice version, not just `consent=true`.
- Withdrawal writes a durable event and blocks future optional sends/exchanges immediately at dispatch; propagate suppression to queued jobs/subprocessors and reconcile acknowledgements.
- Existing lawful retention is evaluated separately. Never promise consent withdrawal deletes all medical/billing evidence.
- Guardian identity/age evidence should be minimal verified references; do not retain full identity documents by default. Reassess access at adulthood and changed guardianship.
- Rights workflow: authenticated request → scope verification → export/correction/restriction/erasure assessment → held-record explanation → execution with evidence. Addenda correct clinical records while preserving history.
- Contractually document clinic/vendor roles, subprocessors, breach duties, retention/deletion and cross-border transfers. India hosting is our residency choice, not a claim that DPDP universally mandates localization.

## Retention and audit integrity
Reject a single global “3–5 years” or automatic “MLC/PCPNDT forever” rule. Product must obtain a jurisdiction/record-class schedule with authority, trigger date, duration and litigation-hold conditions. An MLC flag requests review; an explicit hold prevents deletion until authorized release. No clinical hard deletion until that schedule is approved.

`retention_policy(record_class,jurisdiction,legal_basis,trigger,duration,version)` plus `retention_hold(document_id,authority,reason,release_at,released_by)` drives deletion. Database guards prohibit deleting signed/held records through ordinary roles. Controlled retention worker checks policy and all holds, erases eligible blobs/indexes/caches, and records non-PHI evidence. Backups age out under policy; restore reapplies tombstones and revoked consent before service resumes.

| Audit layer | Mechanism | Limitation |
|---|---|---|
| Transactional | Clinical/financial edit commits with append-only event; deny UPDATE/DELETE to app role | DB superuser can bypass ordinary permissions |
| Evidence chain | Per-tenant sequence + prev_hash + canonical event hash; protected periodic signed digest | Hash chain alone can be rewritten by privileged attacker |
| Independent archive | Continuous export to separate-account WORM/object-lock storage with retention controls | Audit durability lag must be monitored |
| Verification | Daily chain/gap check and archive reconciliation; privileged-access alerts | Requires independent monitoring identity |

Audit reads, exports, sign/addendum, merge, dispense/return, invoice/credit/refund, role/config changes and break-glass. Store actor, reason, scope, entity/version, timestamp, request/session ID, approval reference and changed-field names/hashes. Keep detailed before/after PHI encrypted separately if needed; never paste entire EMR into operational logs. Reject critical mutations if transactional audit cannot persist.

CERT-In directions include specified-incident reporting within six hours and rolling 180-day ICT logs in India for covered entities; run an applicability-aware response process and synchronized clocks. This is distinct from DPDP breach notification. [CERT-In directions](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf), [FAQs](https://www.cert-in.org.in/PDF/FAQs_on_CyberSecurityDirections_May2022.pdf)

## Backup, DR and incident operations
| Failure / tier | Proposed RPO | Proposed RTO | Mechanism / proof |
|---|---|---|---|
| Production AZ/database failure | <=5 min | <=60 min | Multi-AZ managed DB, WAL/PITR, health routing; quarterly failover drill |
| Region loss | <=1h | <=4h | Encrypted India-region backup copy + infrastructure templates; quarterly restore |
| Budget single-node pilot | <=1h | <=8h | Hourly WAL/backup and spare host; no production HA claim |
| Audit archive loss | <=5 min archive lag | <=4h | DB outbox replay + separate immutable archive |

Targets are not measured guarantees. Retain proposed 35-day PITR/daily backup coverage; longer retention follows approved record policy, not backup habit. Monitor backup age/WAL continuity and KMS access. Monthly sample restores verify tenant isolation, signed hashes, invoices and attachment availability. Before reopening after regional failover fence old writers; reconcile provider callbacks and payment intents. Offline clients reauthenticate and reconcile versions.

Incident runbook: detect → contain without destroying evidence → appoint response lead → assess reporting clocks → notify required authorities/affected people → recover from verified point → revoke credentials → reconcile money/clinical changes → post-incident actions. Assign clinic and vendor contacts before launch.

## Release evidence / product questions
- Required: tenant penetration tests, backup drill, privilege review, signed-record tamper tests, provider DPA inventory, incident exercise and retention policy sign-off.
- Confirm clinic/vendor responsibility, permitted cross-branch access, children's-data exemptions, retention by state/record type, and break-glass reviewer.
- P-05 correction requested: distinguish phased DPDP commencement, immediate initial notification versus detailed 72h report, and retention/legal holds from blanket indefinite retention.
