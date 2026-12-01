# 08 — Sprint 3 Cycle 3 Spec: Distributed Rate Limiting, Network-Off PDF & AI Scribe

> **Scope:** Hardens multi-worker auth/OTP rate limits, isolates Chromium PDF rendering from API containers, and specifies the draft-only AI Voice-to-SOAP + deterministic CDS gate.

## 1. Distributed Auth & OTP Rate Limiting (`src/apps/api/app.ts`)

- **Current Gap:** `attempts` (`POST /auth/login`) and `patientRateLimits` (`POST /patient/auth/otp/*`) use in-memory `Map`s keyed inconsistently by `socket.remoteAddress` / `req.ip` (bypassed across workers/restarts, drops all keys at 10k entries).
- **Recommended Implementation (Zero New Deps via `pg`):** `UNLOGGED TABLE rate_limit_bucket(bucket_key text PRIMARY KEY, count integer NOT NULL, reset_at timestamptz NOT NULL)` with atomic `INSERT ... ON CONFLICT (bucket_key) DO UPDATE SET count = CASE WHEN reset_at < now() THEN 1 ELSE count + 1 END, reset_at = CASE WHEN reset_at < now() THEN now() + interval '15 min' ELSE reset_at END RETURNING count` (or Valkey Lua `INCR`/`PEXPIRE` on `valkey/valkey:8-alpine` if an Apache/MIT Redis client is added).
- **Guardrails:** Configure explicit `trust proxy` depth + normalized `req.ip` key extraction and **fail closed (`503`/`429`)** on auth/OTP rate-limit store errors.

## 2. Isolated Network-Off PDF Worker (`src/apps/api/pdf.ts` & `compose.yaml`)

- **Container Image:** Dedicated `pdf-worker` service (`node:24-slim` + Chromium + `fonts-noto-devanagari` `SIL OFL 1.1`, non-root UID, `read_only: true` + `tmpfs: /tmp`, bounded `mem_limit` and concurrency semaphore).
- **Zero-Egress & XSS/SSRF Defense:** Attach `pdf-worker` to an `internal: true` Compose network (zero internet egress); keep HTML `escapeHtml()` and inject `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">` in `prescriptionHtml()` so no untrusted PHI triggers external fetches.

## 3. Draft-Only AI Voice-to-SOAP & Deterministic CDS Gate (`consultation.ts` & `store.ts`)

- **Schema Extension (`consultationFields`):** Add optional `ai_scribe`:
  - `authored_by_ai: z.boolean().default(false)`
  - `source_locale: z.enum(['en', 'hi', 'mr'])`
  - `confidence_flags: z.array(z.strictObject({ field: z.string().max(80), score: z.number().min(0).max(1), flagged: z.boolean(), reason: z.string().max(200).optional() })).max(50).default([])`
  - `transcript_sha256: z.string().regex(/^[a-f0-9]{64}$/)`
- **Hard Clinical Guardrails (`saveDraft` / `sign`):**
  1. AI ASR worker (`Bhashini ULCA` or self-hosted `AI4Bharat IndicWhisper`, strip direct identifiers first) may write **ONLY via `PUT /visits/:id/draft`** — never auto-signs.
  2. Before `POST /clinical-documents/:id/sign` commits (`reviewed_content_hash`), run deterministic server-side CDS checks:
     - **Allergy Cross-Check:** Block/require override when `allergy_status='KNOWN'` substance matches `medications[]`.
     - **eGFR Renal Dosing:** Check latest verified creatinine/eGFR (`lab_result`) against renal-adjusted drug thresholds.
     - **Schedule X / H1 Check:** Enforce `doctor.reg_no`, quantity/duration cap, and `teleconsult` Schedule X block; require explicit `cds_overrides[]` + `CLINICAL_CDS_OVERRIDE` `audit_event` for acknowledged warnings.
