# Role-Separated Portal Architecture & Ponytail Cleanup Design

## 1. Intent & Why
Split the monolithic `src/apps/web/app/page.tsx` (887 lines covering every role in one component) into **5 isolated role portals** (`doctor`, `lab`, `reception`, `medical`, `admin`) with specific, focused workflow pages per portal. Remote developers and specialized agents can own and evolve each role directory independently without merge conflicts or cross-portal blast radius.

Apply **Ponytail** (`DietrichGebert/ponytail` decision ladder: YAGNI → reuse existing code → stdlib/native platform → existing dependencies → minimal implementation) to eliminate duplicate legacy codebases (`backend/`, `frontend/`, `database/`, root `docker-compose.yml`, `APP.md`, `hospital-app-research/`, root orphan cache) and keep the codebase lean, tested, and senior-grade.

## 2. Goals, Non-Goals, and Anti-Goals
- **Goals:**
  - Single authoritative codebase in `src/` (`src/apps/api`, `src/apps/web`, `src/packages/contracts`, `src/db`, `tests/`).
  - Strict physical folder isolation in `src/apps/web/`: `portals/{doctor,lab,reception,medical,admin}/` + dedicated App Router pages `app/{doctor,lab,reception,medical,admin}/...`.
  - Thin `src/apps/web/shared/` layer (API client, auth context with `sessionStorage` token persistence, pagination helper, formatters, `PortalShell`, `LoginScreen`).
  - Five-agent execution: 4 domain portal agents + 1 Admin/Coordinator agent managing `shared/`, `admin/`, cleanup, and end-to-end verification.
- **Non-Goals:**
  - Spinning up 5 separate Next.js apps/ports/builds (rejected under Ponytail: 5x build/port/CORS overhead for identical runtime needs).
  - Modifying authoritative server RBAC, GST/pricing, FEFO, or database RLS semantics.
  - Connecting live external ABDM/NHCX/UPI gateways (synthetic local boundaries remain unchanged).
- **Anti-Goals:**
  - Putting role-specific forms/tables back into a shared god-page or cross-importing components between `portals/<roleA>` and `portals/<roleB>`.
  - Deleting active `src/`, `tests/`, or `docs/` files without verification.

## 3. Approaches Considered
1. **Selected — Isolated Portal Directories + Specific App Router Pages in `src/apps/web/` + Legacy Cleanup:** Keep `src/apps/api`, `src/db`, `src/packages/contracts`, and `tests/` as the single source of truth; refactor `src/apps/web/` into 5 isolated `portals/<role>/` directories with dedicated sub-pages; remove duplicate root `backend/`, `frontend/`, `database/`, `docker-compose.yml`, `APP.md`, `hospital-app-research/`, and root `node_modules/` cache. *Trade-off: 1 Next.js build & 1 port (`3100`), strict per-role directory ownership, zero duplicate package trees.*
2. **Rejected — 5 Standalone Next.js Apps (`apps/doctor-web`, etc.):** Separate `package.json`/ports/CORS per role. *Trade-off: heavy boilerplate, slow builds, violates Ponytail YAGNI.*
3. **Rejected — Keep Root `backend/` + `frontend/` + `database/`:** Discards `src/`'s verified unit/Playwright suite and `src/packages/contracts`.

## 4. Target Directory Layout (`src/apps/web/`)
```text
src/apps/web/
├── app/
│   ├── layout.tsx, globals.css
│   ├── page.tsx                  # Login + role-based portal redirector
│   ├── doctor/                   # Doctor routes
│   │   ├── page.tsx              # Assigned OPD queue & start/open consult
│   │   ├── consult/page.tsx      # Clinical notes, lab ordering, Rx sign/lock, PDF, addendum
│   │   ├── lab-review/page.tsx   # Lab result verification & critical alert ack
│   │   └── ipd/page.tsx          # Inpatient rounds, bed transfer, MAR, clinical discharge
│   ├── lab/                      # Medical Lab routes
│   │   ├── page.tsx              # Lab TAT board & SLA warnings/breaches
│   │   ├── orders/page.tsx       # Create lab order, collect sample, start processing
│   │   ├── results/page.tsx      # Save numeric/text result drafts
│   │   └── alerts/page.tsx       # Critical alerts monitor (status view; ack is doctor-only)
│   ├── reception/                # OPD Reception, Billing & Ward Desk routes
│   │   ├── page.tsx              # Front-desk overview & quick metrics
│   │   ├── patients/page.tsx     # Search & patient registration (UHID/ABHA/dup hint)
│   │   ├── appointments/page.tsx # Doctor slot booking & schedule
│   │   ├── queue/page.tsx        # Check-in token issuance & queue transitions
│   │   ├── billing/page.tsx      # OPD/IPD invoices, cash/UPI QR, Tally XML, TPA claims
│   │   └── ipd/page.tsx          # Wards, bed board, admit/transfer/clean, MAR, physical discharge
│   ├── medical/                  # Medicine / Pharmacy routes
│   │   ├── page.tsx              # Pharmacy snapshot & active SKU/batch counts
│   │   ├── dispense/page.tsx     # Server FEFO dispensing per visit
│   │   ├── inventory/page.tsx    # Goods receipt (`POST /pharmacy/batches`) & batch stock
│   │   ├── returns/page.tsx      # Quarantine returns & pharmacist/admin inspection
│   │   ├── ward-stock/page.tsx   # IPD ward indents (by admission), FEFO issue, return, clear
│   │   └── schedule-h1/page.tsx  # Statutory Schedule H1 register
│   └── admin/                    # Administrator routes
│       ├── page.tsx              # Branch command overview & portal directory
│       ├── modules/page.tsx      # Branch LAB/PHARMACY/IPD toggles (optimistic version)
│       ├── audit/page.tsx        # Paginated PHI-free branch audit log
│       └── overview/page.tsx     # Cross-department `GET /analytics/overview` metrics
├── portals/                      # Role-owned UI & state modules (no cross-portal imports)
│   ├── doctor/
│   ├── lab/
│   ├── reception/
│   ├── medical/
│   └── admin/
└── shared/                       # Coordinator-owned minimal shared kernel
    ├── api.ts                    # fetch wrapper, idemKey/clearIdem, downloadBlob, formatters
    ├── auth.tsx                  # AuthProvider (sessionStorage token + /context + /modules)
    ├── ipd-workflows.ts          # Moved from app/ipd-workflows.ts (paise + claim guard)
    ├── list-pagination.ts        # Moved from app/list-pagination.ts (headers + dedupe)
    ├── PaginationBar.tsx         # Shared pagination button/counter
    ├── PortalShell.tsx           # Role sidebar (module-filtered) + header + error/notice
    └── types.ts                  # Typed DTOs for API responses
```

## 5. Role Routing, Auth & Session Persistence (Settled Calls)
- `AuthProvider` persists the opaque bearer token in `window.sessionStorage` (`clinic_session_token`) so multi-page navigation (`<Link>`) preserves login state without leaking across tabs/restarts, and clears it on `POST /auth/logout` or `401`.
- Role landing routes upon sign-in from `/` (matching seeded roles in `src/scripts/setup.mjs`):
  - `doctor` → `/doctor`
  - `lab_tech` → `/lab`
  - `reception` → `/reception`
  - `billing` → `/reception/billing`
  - `nurse` → `/reception/ipd`
  - `pharmacist` → `/medical`
  - `admin` → `/admin`
- **Multi-role workflow placement (builder call aligned to `src/apps/api/store.ts` `PERMISSIONS`):**
  - `doctor` retains OPD queue advance (`IN_CONSULT`/`COMPLETED`), consultation Rx, inline lab ordering, lab verification/critical ack, and IPD clinical discharge + MAR.
  - `billing` operates inside `/reception/billing` (OPD + IPD provisional/final bills, TPA/NHCX claims, cash/UPI, Tally XML); `nurse` operates inside `/reception/ipd` (ward bed board, cleaning, MAR, physical discharge).
  - `pharmacist` accesses `/medical/ward-stock` by loading `GET /ipd/admissions` directly without importing from `portals/reception/`.
- **Navigation & route guards (builder call):** `PortalShell` scopes the sidebar to the current portal (hiding `LAB`/`PHARMACY`/`IPD` items when disabled by `GET /modules`; inside `/reception/*`, `billing` highlights Billing and `nurse` highlights IPD while keeping `/reception/*` nav accessible; `admin` gets cross-portal links on `/admin`). Portal pages do **not** hard-block cross-portal URLs client-side so `admin` and multi-role flows stay navigable; action buttons gate by `context.role` and server `PERMISSIONS` + RLS remain authoritative.
- Unauthenticated visits to any `/<portal>/*` route render the shared sign-in card inline and redirect/hydrate immediately on login.

## 6. Ponytail Dead-Code & Legacy Cleanup Scope
Per explicit user approval (**Option 2 — delete legacy directories outright**):
- **Remove legacy duplicate root directories/files outright:** `backend/`, `frontend/`, `database/`, root `docker-compose.yml`, `APP.md`, `hospital-app-research/`, root `node_modules/` (orphan `.vite`/`.vitest-cache`), and stale `tests/results/*` logs/screenshots (regenerated during verification).
- **Consolidate & prune `src/`:** Remove monolithic `src/apps/web/app/page.tsx` logic (replaced by tiny `/` login router), move `ipd-workflows.ts` and `list-pagination.ts` into `src/apps/web/shared/` (updating `tests/unit/*.test.ts` imports), and clean `src/scripts/setup.mjs` (remove duplicate `IPD_PHARMA_COMPOSITE` fixture row).
- **Ponytail check:** Zero new npm dependencies added; reuse native HTML forms, `<Link>`, `sessionStorage`, `crypto.randomUUID()`, and existing `qrcode` + `globals.css`.

## 7. Multi-Agent Ownership & Execution Model
- **Agent 5 (Coordinator & Admin Lead):** Implements `src/apps/web/shared/`, `app/page.tsx`, `portals/admin/` + `app/admin/*`, executes Ponytail cleanup, updates Playwright & unit tests, and runs full verification.
- **Agent 1 (Doctor Lead):** Owns exclusively `src/apps/web/portals/doctor/` + `src/apps/web/app/doctor/`.
- **Agent 2 (Lab Lead):** Owns exclusively `src/apps/web/portals/lab/` + `src/apps/web/app/lab/`.
- **Agent 3 (OPD Reception Lead):** Owns exclusively `src/apps/web/portals/reception/` + `src/apps/web/app/reception/`.
- **Agent 4 (Medical / Pharmacy Lead):** Owns exclusively `src/apps/web/portals/medical/` + `src/apps/web/app/medical/`.

## 8. Verification Plan
- `npm run lint` (eslint with `--max-warnings 0` across `src/apps`, `src/packages`, `src/scripts`, `tests`).
- `npm run build:api` and `npm run build:web` (Next.js App Router production build checking all 23 routes + TypeScript strict).
- `npm run test:unit` (all unit tests, including updated `shared/` helper imports and role-routing tests).
- `npm run licenses` (verify Apache-2.0/MIT dependency compliance).
- `npx playwright test --config playwright.mock.config.ts` (multi-portal browser E2E covering Reception, Doctor, Lab, Medical/Pharmacy, IPD, Billing, and Admin across the new separated routes).
- Check PostgreSQL availability; if local DB is reachable, run `npm run test:integration`, else record exact DB status transparently.
