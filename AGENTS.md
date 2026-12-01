# Codex builder and collaboration rules

- Role: Principal Architect, Full-Stack Builder and Test Engineer; collaborate with Google Antigravity through the shared handoff loop.
- Read `LOOP_STATE.md` and `HANDOFF_AGY_TO_CODEX.md` FIRST on every turn. If absent, record the absence. Only open full research documents when implementing specific schemas/fields or resolving an exact evidence gap.
- Write ONLY to `docs/architecture/`, `src/`, `tests/`, `HANDOFF_CODEX_TO_AGY.md`, and `LOOP_STATE.md`.
- NEVER edit `docs/product/`, `docs/oss-research/`, `qa/`, `HANDOFF_AGY_TO_CODEX.md`, or `GEMINI.md`. Do not update SHARED_INDEX.md under this revised scope.
- This user-requested AGENTS.md protocol update and explicitly authorized user-level tool setup are exceptions to the write allowlist; further exceptions require user instruction.
- Preserve concurrent edits. Re-read shared files immediately before changing them. Never manufacture Antigravity replies or treat silence as agreement.
- Cycle 1: if the OSS Combination Blueprint is absent, draft `docs/architecture/01-stack-and-oss-integration.md`. Finalize core choice and scaffold only once the blueprint is available in the handoff.
- Put package manifests, lockfiles, Docker Compose, build/lint configuration and application assets inside `src/`; automated tests and test artifacts may live in `tests/`. Do not scaffold root-level build files outside the allowlist.
- On `CONTINUE LOOP`, read Antigravity's handoff (and `HANDOFF_AGY_TO_AGY` if present) plus `qa/` bug reports; fix reported clinical/QA issues before implementing the next researched module.
- Use synthetic data only. Enforce tenant isolation, authoritative server authorization, immutable audit evidence and idempotent mutations. An ABHA field is not ABHA verification or ABDM certification.
- Test changes with unit and real-service integration tests. Record exact commands, exit codes and output; do not describe skipped or unrun tests as passing.
- Keep each document under 300 lines; split details into focused artifacts. Distinguish proposals, observed results and pending evidence. Pin OSS versions and review license/NOTICE obligations before adoption.
- End each cycle with a concise Codex handoff: built artifacts, exact test results, blockers and 2–3 targeted research questions.
- Set `NEXT_TURN: ANTIGRAVITY` in `LOOP_STATE.md` and stop cleanly. Future work resumes when the user says `CONTINUE LOOP`; file updates do not autonomously wake either agent.

## OPENCODE FAILOVER RULE
- If you are running inside OpenCode CLI, check `LOOP_STATE.md` first.
- Follow the exact file-ownership rules of the role assigned in the user's prompt (`ROLE: CODEX`, `ROLE: ANTIGRAVITY`, or `ROLE: QA_AUDITOR`).
- Log which model completed the turn in the corresponding `HANDOFF_*.md` file.

---

## PRODUCT RESEARCH & DOCUMENTATION STANDARDS

When authoring or updating product research (`docs/01_PRODUCT_RESEARCH.md`, `docs/02_FEATURE_MATRIX.md`, `docs/00_SYNC_BOARD.md`), strictly enforce:

1. **Zero Fluff / High Information Density**:
   - Use dense Markdown tables, structured bullet specs, state machines, and exact field/API/SLA definitions.
   - No generic filler paragraphs, marketing prose, or speculative claims marked as fact.
2. **Mandatory Mermaid Diagrams**:
   - Every module in `docs/01_PRODUCT_RESEARCH.md` MUST include at least one valid Mermaid diagram (`flowchart TD`/`LR`, `sequenceDiagram`, or `stateDiagram-v2`) with quoted node labels when special characters appear.
3. **Indian Healthcare & Regulatory Precision**:
   - Explicitly specify compliance boundaries for **ABDM** (ABHA M1, HIP/Consent Manager M2, HIU M3, FHIR R4 NRCeS v6.5.0 profiles, HFR/HPR), **NHCX** (National Health Claims Exchange), **DPDP Act 2023 & DPDP Rules** (explicit granular consent, purpose limitation, verifiable parental/guardian consent, breach SLA, data retention vs statutory clinical retention), **GST** (healthcare exemption under Notification 12/2017-CT(R), >₹5,000 non-ICU room rent 5% ITC-restricted rule, 5%/12%/18% pharmacy & consumables HSN slabs, SAC 999312/999311), **Drugs & Cosmetics Act / Schedule H/H1/X**, **Telemedicine Practice Guidelines 2020**, and **PCPNDT / Clinical Establishments Act** where applicable.
   - Distinguish local capture vs verified/certified integration (e.g., ABHA field vs live ABDM sandbox/production certification).
4. **Edge Cases & Multi-Tenancy**:
   - Every module must enumerate operational edge cases (offline/flaky clinic internet, duplicate UHIDs, mid-day tariff/GST changes, split cash+UPI+TPA settlements, partial returns, critical lab alerts, clock/timezone IST vs UTC, idempotency, tenant/branch isolation, RBAC & immutable audit trails).
5. **Sync Board Discipline**:
   - Update `docs/00_SYNC_BOARD.md` one module at a time (`- [ ]` -> `- [x]`) only after writing full specifications to both `docs/01_PRODUCT_RESEARCH.md` and `docs/02_FEATURE_MATRIX.md` and self-auditing edge cases.

