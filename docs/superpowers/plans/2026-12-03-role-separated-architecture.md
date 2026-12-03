# Role-Separated Portal Architecture & Ponytail Cleanup Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development + superpowers:dispatching-parallel-agents (5 agents: Coordinator/Admin + 4 parallel Portal Leads) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the 887-line monolithic web workspace into 5 physically isolated role portals (`doctor`, `lab`, `reception`, `medical`, `admin`) with dedicated pages, delete legacy duplicate codebases, and verify all tests.

**Architecture:** `src/apps/api`, `src/db`, `src/packages/contracts`, and `tests/` remain the single backend/test source of truth. `src/apps/web/` is organized into one thin `shared/` kernel plus 5 isolated `portals/<role>/` and `app/<role>/*` slices with zero cross-portal imports and `sessionStorage`-backed bearer sessions.

**Tech Stack:** Next.js 16.4.6 App Router, React 19.2, TypeScript 5.9 (`strict`), Vitest 5.1, Playwright 1.65, ESLint 10 (`--max-warnings 0`), `qrcode` 1.5.4.

**Spec:** [2026-12-03-role-separated-architecture-design.md](file:///C:/Users/Alexa/Desktop/Clinic%20APP/docs/superpowers/specs/2026-12-03-role-separated-architecture-design.md)

## Global Constraints
- Zero new npm dependencies; reuse native HTML forms, `<Link>`, `sessionStorage`, `crypto.randomUUID()`, `globals.css`.
- No cross-portal imports (`portals/<roleA>` must never import from `portals/<roleB>`).
- Only Agent 5 (Coordinator) writes `src/apps/web/shared/`, `app/page.tsx`, `portals/admin/`, `app/admin/`, `tests/`, and root deletions.
- Agents 1–4 write strictly inside their assigned `src/apps/web/portals/<role>/` and `src/apps/web/app/<role>/`.
- Server RBAC (`PERMISSIONS` in `src/apps/api/store.ts`) and RLS remain authoritative; client only gates/hides controls cleanly.
- Maintain synthetic data only; `npm run lint` (`--max-warnings 0`), `build:api`, `build:web`, `test:unit`, `licenses`, and Playwright must pass.

## Review Focus
1. **Session persistence across route navigation & hard reload:** Navigating between `/doctor` → `/doctor/consult` or reloading preserves `token`/`context` via `sessionStorage`, and `logout()` clears it (`role-routes.test.ts` + Playwright reload assertion).
2. **Unauthenticated direct portal URL access:** Visiting `/lab/orders` or `/medical/inventory` without a token renders `LoginScreen` inline and hydrates the requested portal immediately on login (Task 1 `PortalShell` + Playwright assertion).
3. **Disabled branch module filtering:** Toggling `LAB`/`PHARMACY`/`IPD` off via `/admin/modules` hides disabled portal/nav items in `PortalShell` across pages (`ipd-workflows.spec.ts`).
4. **Role landing route mapping & unknown fallback:** Every seeded role (`doctor`, `lab_tech`, `reception`, `billing`, `nurse`, `pharmacist`, `admin`) maps deterministically; unknown roles fall back to `/reception` (`tests/unit/role-routes.test.ts`).
5. **Legacy deletion safety:** Deleting `backend/`, `frontend/`, `database/`, `docker-compose.yml`, `APP.md`, `hospital-app-research/`, root `node_modules/` leaves zero broken imports in `src/` or `tests/` (`build:api`, `build:web`, `test:unit`, `lint`).

---

### Task 1: Ponytail Legacy Cleanup & `src/apps/web/shared/` Kernel (Agent 5 — Coordinator)

**Files:**
- Delete: `backend/`, `frontend/`, `database/`, `docker-compose.yml`, `APP.md`, `hospital-app-research/`, root `node_modules/`, stale `tests/results/*`, `src/apps/web/app/ipd-workflows.ts`, `src/apps/web/app/list-pagination.ts`
- Modify: `src/scripts/setup.mjs:116-120` (remove duplicate `IPD_PHARMA_COMPOSITE` fixture row), `src/apps/web/app/page.tsx`, `tests/unit/ipd-workflows.test.ts`, `tests/unit/list-pagination.test.ts`
- Create: `src/apps/web/shared/{types.ts,ipd-workflows.ts,list-pagination.ts,role-routes.ts,api.ts,auth.tsx,PaginationBar.tsx,LoginScreen.tsx,PortalShell.tsx}`, `tests/unit/role-routes.test.ts`

**Interfaces:**
- Produces in `src/apps/web/shared/role-routes.ts`:
  - `export type PortalId = 'doctor' | 'lab' | 'reception' | 'medical' | 'admin'`
  - `export function landingRouteForRole(role: string): string`
- Produces in `src/apps/web/shared/api.ts`:
  - `export const API_BASE: string`
  - `export function rupees(paise: number): string`
  - `export function idemKey(cache: Map<string, string>, body: unknown): string`
  - `export function clearIdem(cache: Map<string, string>, body: unknown): void`
  - `export async function apiRequest<T>(path: string, token: string, opts?: { body?: unknown; idempotencyKey?: string; method?: string; onHeaders?: (h: Headers) => void }): Promise<T>`
  - `export async function downloadApiBlob(path: string, token: string, filename: string): Promise<void>`
- Produces in `src/apps/web/shared/auth.tsx`:
  - `export function AuthProvider({ children }: { children: ReactNode }): JSX.Element`
  - `export function useClinicAuth(): { token: string; context: Context | null; branchModules: BranchModule[]; ready: boolean; busy: boolean; error: string; setError: (msg: string) => void; login: (email: string, password: string, branchCode: string) => Promise<Context>; logout: () => Promise<void>; refreshModules: () => Promise<BranchModule[]>; moduleEnabled: (key: BranchModuleKey) => boolean }`
- Produces in `src/apps/web/shared/PortalShell.tsx` & `PaginationBar.tsx`:
  - `export interface PortalNavItem { href: string; label: string; module?: BranchModuleKey }`
  - `export function PortalShell({ portal, caption, title, subtitle, nav, error, notice, children }: PortalShellProps): JSX.Element`
  - `export function PaginationBar({ page, label, count, busy, onLoadMore }: PaginationBarProps): JSX.Element | null`

- [ ] **Step 1: Write failing unit tests in `tests/unit/role-routes.test.ts` & update helper test imports**
  - Assert `landingRouteForRole('doctor') === '/doctor'`, `'lab_tech' === '/lab'`, `'reception' === '/reception'`, `'billing' === '/reception/billing'`, `'nurse' === '/reception/ipd'`, `'pharmacist' === '/medical'`, `'admin' === '/admin'`, and `'unknown' === '/reception'`.
  - Update `tests/unit/ipd-workflows.test.ts` and `tests/unit/list-pagination.test.ts` imports to `../../src/apps/web/shared/...`.
- [ ] **Step 2: Run unit tests to confirm expected failure**
  - Run: `npm --prefix src run test:unit` → Expected: FAIL (`role-routes` and moved helpers not found).
- [ ] **Step 3: Delete legacy root files/folders & implement `src/apps/web/shared/` + root `app/page.tsx` + `app/layout.tsx`**
  - Remove `backend/`, `frontend/`, `database/`, `docker-compose.yml`, `APP.md`, `hospital-app-research/`, root `node_modules/`, stale `tests/results/*`.
  - Remove duplicate `IPD_PHARMA_COMPOSITE` line in `src/scripts/setup.mjs`.
  - Move `ipd-workflows.ts` and `list-pagination.ts` into `src/apps/web/shared/`; implement `types.ts`, `role-routes.ts`, `api.ts`, `auth.tsx`, `PaginationBar.tsx`, `LoginScreen.tsx`, `PortalShell.tsx`; wrap `app/layout.tsx` children in `<AuthProvider>`; replace `app/page.tsx` with clean login + `router.replace(landingRouteForRole(ctx.role))`.
- [ ] **Step 4: Run unit tests & lint**
  - Run: `npm --prefix src run test:unit` and `npm --prefix src run lint` → Expected: PASS (all unit tests pass; lint 0 warnings).

---

### Task 2: Doctor Portal (`portals/doctor/` + `app/doctor/*`) — Agent 1 (Parallel)

**Files:**
- Create: `src/apps/web/portals/doctor/{DoctorNav.ts,QueueView.tsx,ConsultView.tsx,LabReviewView.tsx,IpdRoundsView.tsx}`
- Create: `src/apps/web/app/doctor/{page.tsx,consult/page.tsx,lab-review/page.tsx,ipd/page.tsx}`

**Interfaces:**
- Consumes: `src/apps/web/shared/{api,auth,types,PortalShell,PaginationBar}`
- Routes: `/doctor`, `/doctor/consult` (supports `?visitId=`), `/doctor/lab-review`, `/doctor/ipd`

- [ ] **Step 1: Create `DoctorNav.ts` and `/doctor` OPD queue (`QueueView.tsx` + `app/doctor/page.tsx`)**
  - Paginated `/visits`, transition buttons (`Start consult`, `Complete`, `No show`), `Open` links to `/doctor/consult?visitId=<id>`.
- [ ] **Step 2: Create `/doctor/consult` (`ConsultView.tsx` + `app/doctor/consult/page.tsx`)**
  - Visit picker / `?visitId` loader, structured complaints/observations/allergies/assessment/medications/follow-up form, `Save draft`, `Sign prescription` (`doctor` role gated), preview/download PDF, post-sign addendum, plus inline `Order lab test` (`POST /lab/orders`).
- [ ] **Step 3: Create `/doctor/lab-review` (`LabReviewView.tsx` + `app/doctor/lab-review/page.tsx`)**
  - Paginated `labOrders` (`Verify result` on `RESULT_DRAFT` for `doctor`) + `criticalAlerts` (`Acknowledge critical` for `doctor`).
- [ ] **Step 4: Create `/doctor/ipd` (`IpdRoundsView.tsx` + `app/doctor/ipd/page.tsx`)**
  - Active admissions, bed transfer, Nursing MAR (`Open MAR`, `Add MAR order`, `Mark Given`), `Clinical discharge` summary form.

---

### Task 3: Medical Lab Portal (`portals/lab/` + `app/lab/*`) — Agent 2 (Parallel)

**Files:**
- Create: `src/apps/web/portals/lab/{LabNav.ts,TatBoardView.tsx,OrdersView.tsx,ResultsView.tsx,AlertsView.tsx}`
- Create: `src/apps/web/app/lab/{page.tsx,orders/page.tsx,results/page.tsx,alerts/page.tsx}`

**Interfaces:**
- Consumes: `src/apps/web/shared/{api,auth,types,PortalShell,PaginationBar}`
- Routes: `/lab`, `/lab/orders`, `/lab/results`, `/lab/alerts`

- [ ] **Step 1: Create `LabNav.ts` and `/lab` TAT board (`TatBoardView.tsx` + `app/lab/page.tsx`)**
  - Paginated `/lab/orders` table with SLA pills, active counts, quick sample/process triggers, and verify button (doctor-gated).
- [ ] **Step 2: Create `/lab/orders` (`OrdersView.tsx` + `app/lab/orders/page.tsx`)**
  - Create lab order (`POST /lab/orders`) from visits & `/lab/catalog`, plus `Collect sample` and `Start process` queue actions.
- [ ] **Step 3: Create `/lab/results` (`ResultsView.tsx` + `app/lab/results/page.tsx`)**
  - Result draft form (`result_value` / `result_text` / `unit`) for active collected/processing orders.
- [ ] **Step 4: Create `/lab/alerts` (`AlertsView.tsx` + `app/lab/alerts/page.tsx`)**
  - Critical alerts status board (with doctor-only `Acknowledge critical` button).

---

### Task 4: OPD Reception Portal (`portals/reception/` + `app/reception/*`) — Agent 3 (Parallel)

**Files:**
- Create: `src/apps/web/portals/reception/{ReceptionNav.ts,OverviewView.tsx,PatientsView.tsx,AppointmentsView.tsx,QueueView.tsx,BillingView.tsx,IpdDeskView.tsx}`
- Create: `src/apps/web/app/reception/{page.tsx,patients/page.tsx,appointments/page.tsx,queue/page.tsx,billing/page.tsx,ipd/page.tsx}`

**Interfaces:**
- Consumes: `src/apps/web/shared/{api,auth,types,PortalShell,PaginationBar,ipd-workflows}`
- Routes: `/reception`, `/reception/patients`, `/reception/appointments`, `/reception/queue`, `/reception/billing`, `/reception/ipd`

- [ ] **Step 1: Create `ReceptionNav.ts` and `/reception` overview (`OverviewView.tsx` + `app/reception/page.tsx`)**
  - Live snapshot counts (`patients`, `appointments`, `visits`, `availableBeds`) and direct links to each reception desk page.
- [ ] **Step 2: Create `/reception/patients` (`PatientsView.tsx` + `app/reception/patients/page.tsx`) & `/reception/appointments` (`AppointmentsView.tsx` + `app/reception/appointments/page.tsx`)**
  - Search patients, register patient (DOB, precision, phone, gender, optional unverified ABHA, temporary ID, duplicate hints), paginated patients; book doctor slots + paginated appointments.
- [ ] **Step 3: Create `/reception/queue` (`QueueView.tsx` + `app/reception/queue/page.tsx`)**
  - Check-in form (patient, optional appointment, optional doctor), queue stats, paginated today's visits, `Send to doctor` / `No show` actions.
- [ ] **Step 4: Create `/reception/billing` (`BillingView.tsx` + `app/reception/billing/page.tsx`)**
  - Create OPD draft invoice, finalize (`INV/...`), cash payment, UPI QR (`qrcode`), TallyPrime XML download, paginated invoices, plus IPD admission billing (`Generate Provisional Bill` / `Generate Final Bill`) & TPA/NHCX claims (`Prepare claim bundle`, `Record adjudication`, `Record insurer settlement`).
- [ ] **Step 5: Create `/reception/ipd` (`IpdDeskView.tsx` + `app/reception/ipd/page.tsx`)**
  - Admit patient, wards tariff table, real-time Bed Board (`Mark Clean / Available`), transfer bed, Nursing MAR (`Open MAR`, `Add MAR order`, `Mark Given`), and `Complete physical discharge`.

---

### Task 5: Medicine / Pharmacy Portal (`portals/medical/` + `app/medical/*`) — Agent 4 (Parallel)

**Files:**
- Create: `src/apps/web/portals/medical/{MedicalNav.ts,OverviewView.tsx,DispenseView.tsx,InventoryView.tsx,ReturnsView.tsx,WardStockView.tsx,ScheduleH1View.tsx}`
- Create: `src/apps/web/app/medical/{page.tsx,dispense/page.tsx,inventory/page.tsx,returns/page.tsx,ward-stock/page.tsx,schedule-h1/page.tsx}`

**Interfaces:**
- Consumes: `src/apps/web/shared/{api,auth,types,PortalShell,ipd-workflows}`
- Routes: `/medical`, `/medical/dispense`, `/medical/inventory`, `/medical/returns`, `/medical/ward-stock`, `/medical/schedule-h1`

- [ ] **Step 1: Create `MedicalNav.ts` and `/medical` overview (`OverviewView.tsx` + `app/medical/page.tsx`)**
  - Active SKUs, sellable batches count, quarantine pending count, quick navigation cards.
- [ ] **Step 2: Create `/medical/dispense` (`DispenseView.tsx` + `app/medical/dispense/page.tsx`) & `/medical/inventory` (`InventoryView.tsx` + `app/medical/inventory/page.tsx`)**
  - FEFO dispense form linked to visit + address; supplier goods receipt (`POST /pharmacy/batches` with `parseRupeesToPaise`) + live batch stock table.
- [ ] **Step 3: Create `/medical/returns` (`ReturnsView.tsx` + `app/medical/returns/page.tsx`) & `/medical/schedule-h1` (`ScheduleH1View.tsx` + `app/medical/schedule-h1/page.tsx`)**
  - Quarantine patient return form + pharmacist/admin approve/reject inspection table; statutory Schedule H1 register table.
- [ ] **Step 4: Create `/medical/ward-stock` (`WardStockView.tsx` + `app/medical/ward-stock/page.tsx`)**
  - Admission selector (`GET /ipd/admissions`), issue FEFO ward stock (`POST /ipd/admissions/:id/indents`), record partial return, and clear for discharge.

---

### Task 6: Administrator Portal (`portals/admin/` + `app/admin/*`) — Agent 5 (Coordinator)

**Files:**
- Create: `src/apps/web/portals/admin/{AdminNav.ts,AdminHomeView.tsx,ModulesView.tsx,AuditView.tsx,OverviewView.tsx}`
- Create: `src/apps/web/app/admin/{page.tsx,modules/page.tsx,audit/page.tsx,overview/page.tsx}`

- [ ] **Step 1: Create `AdminNav.ts` and `/admin` command view (`AdminHomeView.tsx` + `app/admin/page.tsx`)**
  - Branch context summary, live module badges, and cross-portal directory links (`/reception`, `/doctor`, `/lab`, `/medical`).
- [ ] **Step 2: Create `/admin/modules` (`ModulesView.tsx` + `app/admin/modules/page.tsx`)**
  - Optimistic-versioned `LAB`, `PHARMACY`, `IPD` enable/disable controls (`POST /admin/modules/:key`) syncing `AuthProvider.refreshModules()`.
- [ ] **Step 3: Create `/admin/audit` (`AuditView.tsx` + `app/admin/audit/page.tsx`) & `/admin/overview` (`OverviewView.tsx` + `app/admin/overview/page.tsx`)**
  - Paginated PHI-free `/audit` log table + `GET /analytics/overview` cross-department metrics view.

---

### Task 7: Multi-Portal E2E Tests, Ponytail Final Audit & Full Verification — Agent 5 (Coordinator)

**Files:**
- Modify: `tests/browser/clinic.spec.ts`, `tests/browser/ipd-workflows.spec.ts`

- [ ] **Step 1: Update Playwright browser tests for separated multi-page routes**
  - `tests/browser/clinic.spec.ts`: Verify `/` login routes `reception` → `/reception`, navigate `/reception/patients` → `/reception/appointments` → `/reception/queue`; `doctor` → `/doctor` → `/doctor/consult` (save, sign, PDF) → `/doctor/lab-review`; `lab_tech` → `/lab/orders` → `/lab/results`; `pharmacist` → `/medical/dispense`; `billing` → `/reception/billing` (invoice, finalize, cash, UPI QR, Tally XML); plus reload persistence & mobile viewport checks.
  - `tests/browser/ipd-workflows.spec.ts`: Verify `admin` → `/admin` → `/reception/ipd` + `/medical/ward-stock` + `/reception/billing` (TPA claims) + `/admin/modules` (disable `LAB` hides Lab nav) + `/medical/inventory` (goods receipt) + `/reception/billing` (100-row invoice pagination).
- [ ] **Step 2: Run Ponytail final audit & full verification suite**
  - Run in `src/`:
    - `npm run lint`
    - `npm run build:api`
    - `npm run build:web`
    - `npm run test:unit`
    - `npm run licenses`
    - `node node_modules/@playwright/test/cli.js test --config playwright.mock.config.ts ipd-workflows.spec.ts`
  - Check PostgreSQL availability for `npm run test:integration` and `clinic.spec.ts`; report exact commands, exit codes, and results without exaggeration.
