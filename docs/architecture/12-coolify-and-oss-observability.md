# 12 — Open-Source Tool Evaluation, Coolify Packaging & PHI-Safe Observability

## 1. Seven-Tool Evaluation Summary
| Tool | License | Decision | Rationale |
|---|---|---|---|
| **Coolify** (`coollabsio/coolify`) | Apache-2.0 | **Adopted (Deployment)** | Aligns with self-hosted India VPS deployment (`docs/architecture/05-devops-cost-and-scaling.md`). Added `src/Dockerfile.api`, `src/Dockerfile.web`, `src/compose.prod.yaml`, standalone Next.js option, and `CORS_ORIGINS` env configuration. |
| **GlitchTip** (`glitchtip/glitchtip-backend`) | MIT | **Adopted (PHI-scrubbed)** | Self-hosted Sentry-protocol error tracker. Wired via `src/packages/observability/glitchtip.ts` into `SafeErrors` (`src/apps/api/app.ts`) and `src/apps/web/app/error.tsx` with email/phone/ABHA/token/UUID/query scrubbing. |
| **Umami** (`umami-software/umami`) | MIT | **Adopted (PHI-safe only)** | Cookieless route analytics via `src/apps/web/shared/UmamiTracker.tsx` and `src/packages/observability/umami.ts` (`data-auto-track="false"`, strips query params & UUIDs). |
| **Better Auth** (`better-auth/better-auth`) | MIT | **Deferred (Ponytail)** | Existing `scrypt` + `timingSafeEqual` + branch-scoped `membership` + PostgreSQL RLS sessions already handle staff & patient OTP auth without duplicating session schemas. |
| **PocketBase** (`pocketbase/pocketbase`) | MIT | **Rejected** | Embedded SQLite conflicts with PostgreSQL 16 forced RLS, advisory locks, tenant DEKs, and `src/db/001..014` migrations. |
| **Documenso** (`documenso/documenso`) | **AGPL-3.0** | **Rejected** | Blocked by `src/scripts/check-licenses.mjs` (AGPL forbidden in Apache-2.0 repo); clinical Rx signing already uses immutable version hashes and doctor `reg_no`. |
| **Penpot** (`penpot/penpot`) | MPL-2.0 | **External tool only** | Offline/external UI design tool; not a runtime code dependency. |

## 2. Coolify Deployment (`src/compose.prod.yaml`)
- Point Coolify's Docker Compose resource at `src/compose.prod.yaml` (base directory `/src`) on an India-located VPS.
- Required environment variables: `DB_OWNER_PASSWORD`, `DB_APP_PASSWORD`, `TENANT_KEK_MASTER`, `DEMO_PASSWORD`, `CORS_ORIGINS`, and `NEXT_PUBLIC_API_URL`.
- Optional self-hosted observability variables (leave unset to disable cleanly):
  - `GLITCHTIP_DSN` (API server unhandled 5xx errors)
  - `NEXT_PUBLIC_GLITCHTIP_DSN` (Web portal error boundary)
  - `NEXT_PUBLIC_UMAMI_SCRIPT_URL` & `NEXT_PUBLIC_UMAMI_WEBSITE_ID` (Cookieless sanitized portal route telemetry)

## 3. PHI & Compliance Guardrails
- `src/packages/observability/glitchtip.ts` redacts query strings, `Bearer` tokens, emails, 14-digit ABHA numbers, 10–15 digit phone numbers, and UUIDs before transmitting Sentry v7 envelopes.
- `src/packages/observability/umami.ts` disables auto-tracking and sanitizes URLs so `?visitId=`, search strings, and patient/visit UUIDs never leave the browser.
