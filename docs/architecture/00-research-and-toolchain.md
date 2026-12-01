# 00 — Research record and toolchain verification

Research date: 2026-11-29, Asia/Kolkata. Scope: Phase 1 technical research/specifications only. No application or infrastructure deployed.

## Setup evidence
| Request | Observed result |
|---|---|
| Clone Superpowers | Success: C:/Users/Alexa/.codex/superpowers; commit `22f0b463e7a5e579904dd6211a520321035526f7` |
| Skills junction | Success: C:/Users/Alexa/.agents/skills/superpowers → repository skills; Get-Item reports Junction; 14 skill directories enumerated |
| sequential-thinking MCP | `codex mcp add` succeeded; `codex mcp list` enabled; stdio initialize/list/call succeeded, server 2.2.0 |
| context7 MCP | Registration enabled; stdio initialize/list/resolve/query succeeded, server 4.9.1 |
| Feature flag | `codex features enable collab` succeeded; config contains `[features]` and `collab = true` |
| Runtime discovery distinction | Newly registered MCPs were not exposed as native tools in this already-running session; actual calls used a temporary Node stdio client invoking configured npx packages |
| Feature compatibility | CLI feature list separately reports deprecated multi_agent=true and multi_agent_v2=false; requested collab key persisted, but runtime capability cannot be inferred from that key alone |

User-level writes and package execution required sandbox approvals; approved operations completed. No install step remains failed. Keep existing unrelated config intact. Native skills/MCP discovery should refresh on next turn/new session; filesystem discovery and both server protocols were verified here, not native-tool hot reload. No additional subagents were required; Antigravity worked independently in this shared workspace.

Applied skill-installer guidance with the user's explicit clone/junction layout overriding the generic installer destination. Read Superpowers using-superpowers and Codex platform notes; used verification-before-completion for final checks. Avoid upgrading repository or npx packages silently during implementation: record versions and review upstream changes.

## Research-tool use
- Sequential Thinking: successful decision checkpoint covering modular monolith, tenant isolation, server-authoritative financial/clinical transitions and offline drafts.
- Context7: resolved PostgreSQL to `/websites/postgresql`; queried RLS and received official ALTER TABLE / role / row-security documentation. Confirmed owners normally bypass RLS, FORCE applies policies to owners, and superuser/BYPASSRLS remain exceptions.
- Primary-source web research covered official PostgreSQL/framework documentation, NHA/NRCeS, Meta, Razorpay, MeitY/CERT-In, AWS/GCP and Coolify. Tool outputs are session evidence; nearby links in each document identify the sources.
- ABDM sandbox root returned HTTP 403. Current endpoint/auth/crypto/onboarding details are a bounded follow-up spike, not asserted as verified.

## Product input and decisions
Initial workspace had only APP.md; product handoff appeared while setup was running. Read HANDOFF_AGY_TO_CODEX.md before architecture work, incorporating P-01 through P-06. No full docs/product files or APP.md content were needed. Antigravity's text was preserved; proposed corrections went only into Codex handoff.

| Input | Architecture response |
|---|---|
| Four progressive tiers | One schema and server entitlements; tier activation no per-tenant migration |
| Staff/patient isolation | Separate session audiences, branch/care scope, explicit dependent grants |
| Immutable medical records | Signed versions + addenda, credential-gated signature |
| Queue/LIS/pharmacy/IPD | Persisted state transitions, optional stations, specimen bridge, stock/bed invariants |
| Billing/Tally/NHCX | Exact paise, tax snapshots, credit/refund separation, idempotent export/claim adapters |
| Privacy/retention statements | Phased-rule distinction and authority-based retention holds; no blanket indefinite-retention implementation |

## Assumptions and unresolved evidence
| Item | Status / next owner |
|---|---|
| Next.js + NestJS selection | Proposed; confirm team skill and pilot latency — engineering |
| Offline cache limits and cross-branch access | Proposed; confirm workflow/device governance — product/security |
| Cost estimates | Explicit workload-based allowances; obtain regional SKU quotes and benchmarks — operations |
| Legal/tax applicability | Product claims not converted into fixed rules; state/record-specific review required — qualified reviewers |
| FHIR/ABDM/WhatsApp versions | Pin sandbox-tested versions and account eligibility before implementation — integration |
| HA/RPO/RTO and SLO | Targets; drills/load tests required before contractual guarantees — operations |

## Verification scope
Final checks cover requested file presence, fewer than 300 lines per owned document, local Markdown link targets, balanced code fences, cost arithmetic, persisted configuration and handoff checkpoints. Mermaid source and SQL examples are reviewable specifications; no Mermaid renderer or migration execution was run. No application test suite exists for these newly authored design documents. Acceptance scenarios in 06 are future implementation gates.

## Navigation
1. [Stack and architecture](01-tech-stack-and-architecture.md)
2. [Database schema and ER](02-database-schema-and-er.md)
3. [API and integrations](03-api-and-integrations.md)
4. [Security, privacy and audit](04-security-privacy-and-audit.md)
5. [DevOps, cost and scaling](05-devops-cost-and-scaling.md)
6. [Edge cases and risk register](06-edge-cases-and-risk-register.md)
