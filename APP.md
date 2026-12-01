# Spandan Clinic App — Master Architecture & Product Blueprint (`APP.md`)

> **Platform Model:**
> 1. **Clinic Operations Web App** (`/admin/*`) — Role-based, real-time web application for Reception, Vitals/Staff, Lab, Dietitian, RMO, Doctors, Pharmacy, Diabetes Educator, Billing, and Admin.
> 2. **Responsive Patient Website & Portal** (`/(public)/*` + `/patient/*`) — Mobile-first, zero-install responsive web experience accessible on any screen size (budget Android phones to desktops) in **Marathi (`mr`), Hindi (`hi`), and English (`en`)**. **No native mobile app.**
> 3. **Workspace AI Plugin Integrated:** [`.agents/plugins/spandan-clinic-architect/`](./.agents/plugins/spandan-clinic-architect/plugin.json) (rules + 3 specialized skills validated via `agy plugin validate --strict`).

---

## 1. Executive Vision: What Makes a "Best-of-Best" Clinic App

The best outpatient and specialty clinic platforms (e.g., Epic MyChart + Care Link, Practo/Eka Care, Jane App, Doctolib, Abbott LibreView/Dexcom EHR integrations) win on **five non-negotiable pillars**:

1. **Zero-Friction Patient Front Door (No App Download Required)**
   - Patients in tier-2/tier-3 and rural regions (60–70% of Spandan's base) should never be forced to install a 100 MB app.
   - Everything works via **responsive mobile web + WhatsApp**: pre-visit guidance, QR/pre-arrival check-in, live queue token tracking, digital prescriptions, lab PDFs, diet plans, UPI payments, and browser-based video follow-ups.
2. **Journey-Centric Clinic OS (Not Disconnected Forms)**
   - Weak clinic software splits work into isolated CRUD tabs ("Patients", "Appointments", "Labs").
   - Best-in-class clinic software models the **actual physical + clinical visit as a live multi-station flow** where every role sees the exact queue waiting for them, real-time SSE updates, and persistent safety banners.
3. **Closed-Loop Specialty Care (Endocrinology, Diabetes & Cardiology)**
   - Generic OPD software fails super-specialty clinics. Spandan needs native workflows for:
     - **90-minute Lab TAT** tracking & critical-value escalation
     - **CGM (14-day sensor) & Glucometer** time-in-range (TIR) / hypoglycemia charts
     - **GDM (Gestational Diabetes)** tight-control threshold alerts & 1-month remote monitoring
     - **Dietitian + Diabetes Educator** structured checklists (insulin technique, pump, glucometer, foot care)
     - **Cardio-Endocrine safety** (renal eGFR, pregnancy, drug allergy, and hypoglycemia alerts)
4. **WhatsApp + ABDM Interoperability**
   - WhatsApp acts as the push channel (slot confirmations, fasting prep, "2 tokens ahead of you" alerts, signed Rx & lab PDFs, 7-day free follow-up nudges).
   - **ABDM / ABHA** readiness (FHIR R4 + HIP/HIU + Consent Manager) and **India DPDP Act** compliance protect patient data and future-proof interoperability.
5. **Operational Clarity Without Public Leakage**
   - Internal KPIs (waiting times, station bottlenecks, lab SLA breaches, daily collections) power the Clinic Web App's **Command Center**, while staying strictly hidden from public/patient views.

---

## 2. Current Foundation vs. Gaps in This Repository

Before building anything new, here is an exact audit of what already exists in `C:\Users\Alexa\Desktop\website` and what must be connected, extended, or built.

### 2.1 Already Built & Active
| Layer | What Exists Today | Location |
|---|---|---|
| **Frontend Public & i18n** | Next.js 16, React 19, Tailwind CSS, Framer Motion, `en`/`hi`/`mr` switcher, WhatsApp deep links, calculators (BMI, BP, Diabetes Risk), doctors, packages, articles, videos | [`frontend/src/app/(public)/`](./frontend/src/app/(public)/), [`frontend/src/lib/i18n.ts`](./frontend/src/lib/i18n.ts), [`frontend/src/lib/settings.ts`](./frontend/src/lib/settings.ts) |
| **Backend Core & Security** | Express + TypeScript, PostgreSQL pool, CSRF, Helmet, rate limiting, JWT/session auth, RBAC, `auditSensitiveAccess`, `vendorGate`, lifecycle readiness probes | [`backend/src/index.ts`](./backend/src/index.ts), [`backend/src/security/permissions.ts`](./backend/src/security/permissions.ts) |
| **Mounted Clinical APIs** | Patient records, Medications, Medical documents, Observations, Device integrations (CSV import), Privacy/DPDP requests, Admin SSE event stream | [`backend/src/routes/`](./backend/src/routes/), [`backend/src/services/adminEventStream.ts`](./backend/src/services/adminEventStream.ts) |
| **Database Schema** | Migrations `001` through `048` covering appointments state machine, remote intake links, patient identity review, medications, observations, device imports, payments/direct UPI UTR, doctor CVs | [`backend/migrations/`](./backend/migrations/) |
| **Governance & CI** | 25+ policy checks (`release:check`, `migrations:check`, `privacy-security:check`, `clinical-auth:check`, etc.) + dedicated worker runtime (`worker.ts`) | [`scripts/`](./scripts/), [`infrastructure/`](./infrastructure/), [`package.json`](./package.json) |

### 2.2 Dormant / Partially Wired Modules in the Repo
- **Admin UI routes exist on disk** under `frontend/src/app/admin/(protected)/` for `appointments`, `calendar`, `diagnostic-tests`, `intake`, `leads`, `notifications`, `package-orders`, and `payments` — **however**, [`AdminLayout.tsx`](./frontend/src/components/layout/AdminLayout.tsx) currently surfaces only 5 nav items (`Dashboard`, `Patient Records`, `Medical Documents`, `Privacy & Security`, `Sessions`), and [`backend/src/index.ts`](./backend/src/index.ts) does not mount routes for appointments, calendar, intake, leads, notifications, diagnostic tests, or payments.
- **Role gap in [`permissions.ts`](./backend/src/security/permissions.ts):** Roles currently include `admin`, `system_admin`, `manager`, `staff`, `reception`, `doctor`, `billing`, `content_editor` — missing dedicated Spandan clinical roles: `rmo`, `dietitian`, `educator`, `lab_tech`, and `pharmacist`. Also `PERMISSIONS.PRESCRIBE` is explicitly disabled (`// Prescribing is a future regulated workflow and is intentionally granted to no role`).

### 2.3 Completely New Modules Required for a Full Clinic App
1. **Live 13-Step Visit & Queue/Token Engine** (physical + online tokens, station routing, wait-time estimation, lobby TV display).
2. **Role-Specific Clinical Workbenches** (Reception Desk, Vitals Station, In-House Lab 90-min TAT Board, Dietitian Planner, RMO Pre-Assessment, Doctor EMR + Digital Rx, Pharmacy Dispensing + Inventory, Diabetes Educator Checklist).
3. **Responsive Patient Portal (`/patient/*`)** (OTP/ABHA login, family profile switcher, live token tracker, visit-step status, downloadable Rx/lab/diet PDFs, prior-report upload, 7-day free follow-up booking, GDM/CGM home log submission).
4. **Closed-Loop Lab & Pharmacy Modules** (test requisitions, sample barcodes, reference-range flagging, medicine stock/batch/expiry, POS + 5%/25% discount rules).
5. **Browser Teleconsultation & Remote Monitoring** (WebRTC video room inside responsive web, GDM/CGM alert triage queue).
6. **External Integration Plugins** (Meta WhatsApp Cloud API templates/webhooks, ABDM/ABHA HIP+HIU, Razorpay/UPI webhooks, CGM/Glucometer parsers).

---

## 3. How Clinic Apps Are Structured (System Architecture)

```text
+-----------------------------------------------------------------------------------+
|                        RESPONSIVE WEB PRESENTATION LAYER                          |
|  (Single Next.js 16 + React 19 + Tailwind App — Zero Native Mobile App Required)  |
|                                                                                   |
|  1. Public & Responsive Patient Portal          2. Clinic Operations Web App      |
|     /(public)/*  +  /patient/*                     /admin/*  +  /display/queue    |
|     - Phone-first responsive (320px–4K)            - Role-tailored workbenches    |
|     - Marathi / Hindi / English (i18n)             - Live SSE station queues      |
|     - Live Token Tracker & Visit Steps             - Keyboard-fast EMR & Rx       |
|     - Reports, Rx, Diet, UPI, Video Call           - Lab 90m SLA & Pharmacy POS   |
+-----------------------------------------+-----------------------------------------+
                                          | HTTPS / JSON / SSE (Real-time)
                                          v
+-----------------------------------------------------------------------------------+
|                        EXPRESS + TYPESCRIPT CORE API LAYER                        |
|  Auth (Staff RBAC + Patient OTP/ABHA) | Zod Validation | Idempotency | Audit Log  |
|                                                                                   |
|  [Visit & Queue Engine]  [EMR & Prescriptions]  [Lab & 90m TAT]  [Pharmacy & POS] |
|  [Diet & Educator Care]  [GDM / CGM / RPM]      [Billing & UPI]  [Telehealth]     |
+-----------------------------------------+-----------------------------------------+
                    |                                            |
                    v                                            v
+---------------------------------------+    +--------------------------------------+
|        POSTGRESQL (ACID + Audit)      |    |     BACKGROUND WORKER (worker.ts)    |
|  - Transactional visit state machine  |    |  - Outbox pattern (WhatsApp / Email) |
|  - Immutable signed clinical records  |    |  - 90-min Lab SLA escalation timers  |
|  - Consent & DPDP audit logs          |    |  - 7-day follow-up & GDM reminders   |
|  - Inventory, batches, UPI receipts   |    |  - CGM CSV/API parsing & alerts      |
+---------------------------------------+    +-------------------+------------------+
                                                                 |
                                                                 v
                                             +--------------------------------------+
                                             |   HEALTHCARE INTEGRATION PLUGINS     |
                                             |  WhatsApp Cloud | ABDM/ABHA | UPI    |
                                             |  WebRTC Video   | CGM/LIS   | Print  |
                                             +--------------------------------------+
```

### Key Architectural Rules (How Good Clinic Apps Are Built)
1. **State Machines Over Loose Status Strings:** Every appointment, visit token, lab order, pharmacy order, and UPI payment must transition through validated, transactional PostgreSQL state machines with `Idempotency-Key` headers (extending the pattern in migrations `015` and `037`).
2. **Immutable Clinical History + Addendums:** Once a doctor signs a consultation note or prescription, or a lab verifies a report, records are **locked**. Corrections create versioned addendums with actor, timestamp, and reason.
3. **Real-Time Event Bus (SSE + Outbox):** When Reception checks in a patient or Lab marks a 90-min report ready, an internal domain event triggers:
   - Live UI refresh in the next station's browser via SSE (`AdminRealtimeBridge`),
   - Live update on the patient's mobile web token tracker,
   - Outbound WhatsApp template queued reliably in PostgreSQL for `worker.ts`.
4. **Two Separate Auth Contexts:**
   - **Staff Auth (`/api/admin/auth/*`):** Strict RBAC (`requirePermission`), short-lived sessions, session management, sensitive-access audit logs.
   - **Patient Auth (`/api/patient/auth/*`):** Mobile OTP (WhatsApp/SMS) or ABHA OTP with family-member profile switching, scoped strictly to that patient/family's consented records.
5. **Offline-Tolerant & Low-Bandwidth Design:** Cache patient-facing static guidance, Marathi UI bundles, and downloaded prescriptions/diet plans via Service Worker (PWA capabilities inside the responsive website) without requiring Play Store/App Store installs.

---

## 4. Complete Feature Blueprint (Spandan + Any World-Class Clinic)

### Part A — Responsive Patient Website & Portal (Any Screen Size)
Designed for patients and caregivers on low-cost Android phones up to desktop monitors:

1. **Multilingual Digital Front Door (`/(public)/*`)**
   - **Your Visit, Step by Step (`/visit`):** Explains the 13-step structured journey in plain Marathi/Hindi/English so patients understand why vitals, dietitian, RMO, lab, and educator happen around the doctor consult.
   - **Care Team & Programmes (`/care`, `/programmes`):** Showcases GDM (1-month support), CGM (14-day sensor), Diabetes, Cardiac (25% new-patient discount), Obesity, and Whole-Body packages with clear inclusions (free dietitian counselling, free 7-day follow-up, 5% pharmacy discount, 90-min lab reports).
   - **Transparent Scheduling Logic (`/contact`):** Morning priority for outstation, pregnant, and pediatric diabetes patients; evening/afternoon for local and cardiology patients — reducing 8 a.m. crowding complaints.
2. **Frictionless Patient Portal (`/patient/*`)**
   - **1-Tap Phone OTP / ABHA Login + Family Switcher:** Manage self, elderly parents, and children from one phone number.
   - **Smart Appointment & Slot Request:** Slot booking with clinical/travel priority tagging, or 1-tap WhatsApp pre-filled booking; automated fasting vs. non-fasting prep card.
   - **QR Self Check-In & Live Queue Tracker (`/patient/visit/[tokenId]`):**
     - Scan reception QR or open WhatsApp link -> see live status across all 13 steps (e.g., *"Step 6: Lab Sample Collected — Report expected by 11:45 AM"*, *"Doctor Queue: Now Serving #14 | Your Token #17"*).
   - **Unified Health Vault:**
     - Download digital **Prescriptions** (with Marathi/Hindi dosage pictograms: morning/afternoon/night, before/after food), **Lab Reports**, **Diet Plans**, and **Payment Invoices**.
     - **Upload Prior Records:** Camera/photo upload of outside lab PDFs or old prescription strips *before* arriving, so RMO/Doctor can review immediately.
   - **Home Monitoring Logs (Diabetes, GDM, Cardiac):**
     - Simple mobile-friendly entry for Fasting/PP sugar, BP, weight, or CGM screenshot/CSV upload; triggers alerts to Dietitian/Educator if out of target range.
   - **Browser Teleconsultation (`/patient/teleconsult/[id]`):**
     - Join video follow-ups directly in Chrome/Safari (no app download), pay consultation fee via UPI beforehand, receive e-Rx on screen + WhatsApp immediately after call.
   - **7-Day Free Follow-Up & Feedback Card:**
     - Countdown badge showing active 7-day free follow-up window + 2-tap emoji/Marathi feedback prompt after exit.

---

### Part B — Clinic Operations Web App (`/admin/*`)

Organized around **who is working and what patient is in front of them**, mapped directly to Spandan's 13-step journey:

| Step | Station / Role | Core Web App Screen & Capabilities |
|---|---|---|
| **1–2** | **Reception (`reception`)** | **Front Desk & Queue Board:** Appointment calendar (morning outstation/GDM/pediatric vs. evening/cardiology blocks), walk-in registration, fuzzy duplicate-patient check (extends migration `040`), ABHA link, QR/WhatsApp check-in, token issuance, priority tag, old-prescription scan prompt. |
| **3** | **Triage / Staff (`staff`)** | **Old Record & Advised Test Check:** View uploaded/scanned prior Rx & labs; trigger "Doctor Conference Call" flag if patient is unsure about advised tests. |
| **4** | **Billing (`billing` / `reception`)** | **Package & Billing Counter:** Dynamic service pricing, package enrollment, auto-apply rules (25% new-patient cardiology discount, 5% pharmacy discount), Cash / Card / Direct UPI UTR verification / Razorpay link, itemized GST receipt + WhatsApp PDF. |
| **5** | **Vitals Station (`staff`)** | **Vitals & Anthropometry Pad:** Height, weight, auto-BMI, BP (sitting/standing), SpO2, pulse; mandatory **parents' height fields for <18y**; cross-verification sign-off flag; instant abnormal BP/hypoglycemia alert banner. |
| **6** | **In-House Lab (`lab_tech`)** | **Lab Workbench & 90-Min TAT Timer:** Digital test requisitions auto-generated from Reception/Doctor orders -> barcode label print -> sample collected timestamp -> **live 90-minute countdown timer** (amber at 65m, red at 80m) -> structured numeric entry + PDF report upload + critical value escalation to Doctor. |
| **7** | **Dietitian (`dietitian`)** | **Nutrition & Meal Planner:** 24-hr dietary recall, calorie/carb targets, Marathi/Hindi/English diet template library (Diabetes, GDM, Cardiac low-sodium, Obesity), link to CGM/sugar patterns, printable + WhatsApp-deliverable diet sheet. |
| **8** | **RMO (`rmo`)** | **Structured History & Med Reconciliation:** Chief complaints, diabetes/cardiac history, complication screening (neuropathy, retinopathy/fundus, nephropathy), current medication strip reconciliation (`adminMedications`), pre-drafted summary ready for Doctor cabin. |
| **9** | **Consultant Doctors (`doctor`)** | **Single-Screen Clinical Cockpit:** Persistent safety banner (allergies, pregnancy/GDM, eGFR, cardiac flags) + longitudinal vitals/HbA1c/lipid/CGM TIR graphs + RMO summary + Dietitian notes + one-click lab/package ordering + **Digital e-Prescription** (generic/brand search, dose calculator, Marathi/Hindi instructions, favorite regimens) + **In-Cabin Counseling Checklist** + digital signature + 7-day follow-up & programme enrollment. |
| **10** | **Pharmacy (`pharmacist`)** | **Dispensary & Inventory Console:** Live feed of signed e-Rx -> batch/expiry selector -> auto 5% clinic discount -> patient counseling checklist (timing with meals, hypoglycemia signs) -> stock ledger deduction + near-expiry & low-stock alerts. |
| **11** | **Diabetes Educator (`educator`)** | **Device & Skill Sign-Off Console:** Structured competency checklists for **Insulin pen technique**, **Glucometer usage**, **CGM sensor application (14-day clock starts)**, **Insulin pump**, **Foot care**, plus scheduled day-3 / day-7 / day-14 follow-up tasks. |
| **12–13** | **Command Center (`manager` / `admin`)** | **Clinic Ops Dashboard (Internal Only):** Live bottleneck view (patients waiting per station), 90-min lab SLA compliance %, doctor session pause/delay broadcaster, daily cash/UPI/card tally, missed-call / lead recovery queue, DPDP privacy & audit console. |

---

### Part C — Lobby / Waiting Room Display (`/display/queue`)
- Dedicated full-screen TV/tablet route inside the clinic.
- **Privacy-Safe:** Displays **Token Number + Initials/Masked ID + Current Station** (e.g., `T-18 -> Dietitian Cabin`, `T-15 -> Dr. Pawal`, `T-12 -> Lab Report Ready`), plus doctor session status and multilingual patient education slides.

---

## 5. High-Value Additions ("Best-of-Best" Differentiators We Can Add)

Beyond standard clinic software, these features will make Spandan's platform stand out:

1. **AI Clinical Copilot & Marathi Voice-to-SOAP (Human-in-the-Loop)**
   - RMO/Doctor/Dietitian speaks or dictates quick notes in English/Marathi/Hindi -> AI structures into SOAP sections, suggests ICD-10/SNOMED tags, and generates a **patient-friendly Marathi visit summary** (always reviewed and signed by the clinician; never autonomous).
2. **Smart Lab & CGM Pattern Summaries**
   - Automatically compute **Time in Range (TIR 70–180 mg/dL)**, **Time Below Range (<70 mg/dL)**, nocturnal hypoglycemia clusters, and post-meal spike windows from uploaded CGM/glucometer CSVs (`adminDeviceIntegrations.ts`), surfacing a 3-line visual summary in Doctor, Dietitian, and Cardiology charts.
3. **Proactive GDM & Chronic-Care Rule Engine**
   - Automated background rules in `worker.ts`:
     - GDM patient logs fasting `>= 95 mg/dL` or 1h PP `>= 140 mg/dL` twice -> flagged immediately in Dietitian & Doctor inbox.
     - Day-6 after first visit -> automatic Marathi WhatsApp reminder: *"Your free 7-day follow-up window expires tomorrow — tap to book."*
     - Day-12 of CGM sensor -> educator reminder for 14-day review & sensor removal.
4. **Automated Missed-Call & Reception Load Offloader**
   - Webhook from clinic phone/IVR or WhatsApp captures missed calls -> auto-creates a callback lead in `/admin/leads` and sends an instant WhatsApp message with clinic timings, scheduling logic, and pre-registration link.
5. **Post-Visit Sentiment Guardrail**
   - 2 hours after exit, patient receives a 1-tap feedback link on WhatsApp. Ratings `<= 3/5` alert the Clinic Manager immediately for service recovery *before* frustration turns into a negative public review.
6. **Clinic Consumables, Equipment & Maintenance Tracker**
   - Track calibration & maintenance schedules for **Fundus Camera, FibroScan, Body Composition Analyzer, ECG, and Lab Analyzers**, plus CGM sensor & lab reagent stock.

---

## 6. Recommended Plugins & External Integrations

### 6.1 AI Engineering Plugin (Already Integrated in This Repo)
- **Plugin:** [`.agents/plugins/spandan-clinic-architect/`](./.agents/plugins/spandan-clinic-architect/plugin.json)
- **Active Rules:** [`rules/AGENTS.md`](./.agents/plugins/spandan-clinic-architect/rules/AGENTS.md) — enforces dual-surface architecture, DPDP/clinical safety, Marathi-first responsive UX, and the 13-step visit integrity across every future coding session.
- **On-Demand Skills:**
  - `clinic-app-architect` — database, backend, frontend, and policy-gate checklist.
  - `clinical-workflow-and-safety` — 13-step state machine and clinical guardrails.
  - `healthcare-integrations` — WhatsApp, ABDM/FHIR, UPI, CGM/LIS, and WebRTC patterns.

### 6.2 Runtime Software & Healthcare Integration Plugins (To Integrate in the App)
| Plugin / Adapter | Purpose | Recommended Provider / Standard | Integration Pattern |
|---|---|---|---|
| **Messaging & Bot** | Confirmations, live queue alerts, PDF delivery, follow-up nudges | **Meta WhatsApp Cloud API** (extend [`whatsapp.ts`](./backend/src/services/whatsapp.ts)) | Outbox table + `worker.ts` + signed inbound webhook |
| **National Health Stack** | ABHA ID verification, longitudinal health records | **ABDM Sandbox / Prod** (HIP + HIU + Consent Manager, **FHIR R4**) | Dedicated `abdm/` adapter module + consent ledger |
| **Payments & Billing** | Instant UPI QR, payment links, auto-reconciliation | **Razorpay / PhonePe + Direct UPI UTR** (extend migrations `008`, `044–047`) | Webhook verification + idempotent receipt ledger |
| **Teleconsultation** | Zero-install browser video consults for remote/GDM/outstation patients | **LiveKit / Daily.co / Jitsi WebRTC** | Token-gated room URL inside `/patient/teleconsult/[id]` & Doctor Cockpit |
| **CGM & Glucometer** | Automated glucose trends & AGP graphs | **CSV / PDF parser + LibreView / Dexcom API adapters** (extend [`adminDeviceIntegrations.ts`](./backend/src/routes/adminDeviceIntegrations.ts)) | Async parser worker -> `clinical_observations` |
| **Lab & Printing** | Analyzer results & physical tokens/Rx labels | **HL7 v2 / ASTM LIS bridge** + **ESC/POS Thermal / PDFKit** | Local clinic print/LIS agent pushing over TLS |
| **SMS Fallback** | OTPs & non-WhatsApp rural patients | **MSG91 / Kaleyra (DLT-registered India)** | Fallback channel inside notification worker |

---

## 7. Target Repository & Module Structure

Extending the existing `frontend/` and `backend/` structure cleanly without breaking existing routes or policy checks:

```text
website/
├── APP.md                                  # This master blueprint
├── .agents/plugins/spandan-clinic-architect/ # Workspace AI plugin (rules + 3 skills)
├── backend/
│   ├── migrations/
│   │   ├── 001..048_*.sql                  # Existing schemas
│   │   ├── 049_package_care_inclusions.sql # Package inclusions & follow-up windows
│   │   ├── 050_clinic_roles_and_stations.sql # RMO, dietitian, educator, lab_tech, pharmacist
│   │   ├── 051_visit_journey_queue.sql     # 13-step visit state machine + live tokens
│   │   ├── 052_lab_orders_and_tat.sql      # Lab requisitions, samples, 90-min SLA, results
│   │   ├── 053_prescriptions_and_pharmacy.sql # e-Rx, batches, stock ledger, dispensing
│   │   ├── 054_diet_educator_programmes.sql # Diet plans, educator checklists, GDM/CGM tracking
│   │   ├── 055_patient_portal_and_abdm.sql # Patient OTP sessions, family links, ABHA consent
│   │   └── 056_teleconsult_and_feedback.sql # Video rooms, post-visit feedback
│   └── src/
│       ├── routes/
│       │   ├── public*.ts                  # Existing public routes
│       │   ├── patient/                    # Patient portal APIs (auth, visit, vault, logs, teleconsult)
│       │   ├── admin/                      # Re-mounted + new clinic station APIs
│       │   │   ├── appointments.ts, calendar.ts, intake.ts, leads.ts, payments.ts
│       │   │   ├── visitQueue.ts           # 13-step station transitions & live tokens
│       │   │   ├── labOrders.ts            # Lab requisitions, TAT, result verification
│       │   │   ├── prescriptions.ts        # Doctor digital Rx + safety checks
│       │   │   ├── pharmacy.ts             # Dispensing, stock, batch/expiry
│       │   │   ├── dietAndEducation.ts     # Diet plans & diabetes educator checklists
│       │   │   └── displayQueue.ts         # Privacy-safe lobby display feed
│       │   └── webhooks/                   # WhatsApp inbound, Razorpay/UPI, ABDM callbacks
│       ├── services/                       # Business logic, state machines, AI copilot, FHIR mapper
│       └── worker.ts                       # Outbox dispatcher, 90m SLA monitor, GDM/7-day alerts
└── frontend/
    └── src/
        ├── app/
        │   ├── (public)/                   # Responsive website: /, /visit, /care, /programmes, /contact, /about, /packages, /doctors, /health
        │   ├── patient/                    # Responsive Patient Portal (login, dashboard, live-token, reports, prescriptions, logs, teleconsult)
        │   ├── display/queue/              # Clinic waiting-room TV token board
        │   └── admin/(protected)/          # Clinic Web App (station queues, reception, vitals, lab, dietitian, rmo, doctor, pharmacy, educator, billing, command-center)
        ├── components/
        │   ├── clinic/                     # Shared clinical banners, 13-step stepper, Rx builder, CGM chart
        │   └── patient/                    # Mobile-first token tracker, family switcher, log widgets
        └── locales/                        # Full en / hi / mr dictionaries for public + patient + Rx instructions
```

---

## 8. Phased Build Roadmap

### Phase 0 — Foundation & Dormant Asset Activation (Weeks 1–2)
- Update [`backend/src/security/permissions.ts`](./backend/src/security/permissions.ts) to add `rmo`, `dietitian`, `educator`, `lab_tech`, `pharmacist` roles and gated `PRESCRIBE` permission for `doctor` only.
- Audit and re-mount dormant backend routes (`appointments`, `calendar`, `intake`, `leads`, `payments`, `notifications`, `diagnostic-tests`) and restore role-filtered navigation in [`AdminLayout.tsx`](./frontend/src/components/layout/AdminLayout.tsx).
- Launch Phase-1 public trust pages (`/visit`, `/programmes`, `/about`, `/care` allied team, `/contact` scheduling logic) in English + Marathi.

### Phase 1 — Live 13-Step Queue, Reception, Vitals & Lobby Display (Weeks 3–5)
- Build `051_visit_journey_queue.sql` + `visitQueue.ts` state machine + SSE live updates.
- Ship **Reception Desk** (appointment/walk-in/priority tags/token print), **Vitals Pad** (with <18y parent heights & dual-verify), and **Lobby TV Display (`/display/queue`)**.
- Ship **Patient Live Token Tracker (`/patient/visit/[tokenId]`)** reachable directly from a WhatsApp/SMS link without mandatory password setup.

### Phase 2 — Clinical Core: Lab 90m TAT, RMO, Doctor e-Rx, Dietitian & Educator (Weeks 6–10)
- Build **In-House Lab Workbench** with 90-minute SLA countdown timers and critical-value alerts.
- Build **RMO Pre-Assessment**, **Dietitian Meal Planner**, and **Diabetes Educator Competency Console**.
- Build **Doctor Single-Screen Cockpit** with persistent safety banner, CGM/HbA1c trends, Digital e-Rx (Marathi/Hindi dosage instructions), and in-cabin counselling sign-off.
- Auto-deliver signed Rx, lab PDFs, and diet sheets via **WhatsApp Cloud API**.

### Phase 3 — Pharmacy, Billing Reconciliation & Full Patient Health Vault (Weeks 11–14)
- Build **Pharmacy Dispensing & Inventory** (batch/expiry, FEFO deduction, 5% clinic discount).
- Connect **UPI / Razorpay / Package Split Billing** (`044–047` + new pharmacy POS).
- Launch full **Responsive Patient Portal (`/patient/*`)** with OTP login, family profile switching, longitudinal vault, prior-report upload, and 7-day free follow-up booking.

### Phase 4 — Specialty Programmes, Teleconsultation, ABDM & AI Copilot (Weeks 15–20)
- Launch **GDM & CGM Remote Monitoring** dashboards + automated threshold alerts.
- Launch **Browser WebRTC Teleconsultation** for outstation, GDM, and follow-up visits.
- Integrate **ABDM / ABHA** (HIP + HIU + Consent Manager + FHIR R4 bundles).
- Enable **AI Clinical Scribe / Marathi Summary Copilot** and **Post-Visit Sentiment Guardrail**.

---

## 9. Definition of Done & Verification Gates
Every phase and PR must pass:
1. **Typecheck & Unit/Integration Tests:** `npm run typecheck`, `npm test`, and Playwright responsive viewport tests (`360px` mobile, `768px` tablet, `1440px` desktop).
2. **Database & Security Policy Gates:** `npm run release:check` (migrations validation, RBAC clinical authorization, privacy/security, secrets, environment isolation).
3. **Accessibility & Multilingual Check:** Zero axe-core critical violations and complete `en`/`hi`/`mr` coverage for all patient-facing flows.
