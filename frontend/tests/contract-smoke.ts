import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  calculateNews2,
  evaluateMedicationSafety,
  maskAbhaNumber,
  maskPhoneNumber,
} from "../src/lib/clinical-cds";

/**
 * Contract & Responsive/Accessibility Static Verification (S4.F3)
 * Validates alignment against docs/API_CONTRACT.md:
 * 1. API client enforces Idempotency-Key on POST/PUT and avoids CORS-forbidden If-Match header.
 * 2. Lobby TV (/display/queue) authenticates via initial WS auth frame & emits zero PHI.
 * 3. Zero clinical PHI persistence in localStorage or IndexedDB.
 * 4. All Sprint 1-4 routes and accessible landmarks exist.
 */

const rootDir = path.resolve(import.meta.dirname, "..");

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(rootDir, rel), "utf8");
}

const apiClientCode = readSrc("src/lib/api-client.ts");
assert.ok(
  apiClientCode.includes('headers["Idempotency-Key"]'),
  "api-client.ts must attach Idempotency-Key on mutating requests"
);
assert.ok(
  !apiClientCode.includes('headers["If-Match"]'),
  "api-client.ts must use body expected_version instead of CORS-disallowed If-Match header"
);
assert.ok(
  apiClientCode.includes("/auth/login") &&
    apiClientCode.includes("/visits/check-in") &&
    apiClientCode.includes("/ipd/admissions") &&
    apiClientCode.includes("/exports/tally"),
  "api-client.ts must wire core contract endpoints"
);

const boardCode = readSrc("src/app/display/queue/page.tsx");
assert.ok(
  boardCode.includes('type: "auth", ticket'),
  "Lobby TV must send ticket in initial WS auth frame, not query string"
);
assert.ok(
  !boardCode.includes("patient_name") &&
    !boardCode.includes("abha") &&
    !boardCode.includes("diagnosis"),
  "Lobby TV must never reference patient_name, abha, or diagnosis"
);

const authCode = readSrc("src/lib/auth-context.tsx");
assert.ok(
  !authCode.includes("localStorage") && !authCode.includes("indexedDB"),
  "auth-context.tsx must not use localStorage or indexedDB"
);

const shellCode = readSrc("src/components/AppShell.tsx");
assert.ok(
  shellCode.includes("Skip to main content") && shellCode.includes('id="main-content"'),
  "AppShell must include accessible skip link and main landmark"
);

const requiredRoutes = [
  "src/app/login/page.tsx",
  "src/app/display/queue/page.tsx",
  "src/app/(portal)/patient/page.tsx",
  "src/app/(app)/dashboard/page.tsx",
  "src/app/(app)/reception/page.tsx",
  "src/app/(app)/opd/page.tsx",
  "src/app/(app)/ipd/page.tsx",
  "src/app/(app)/pharmacy/page.tsx",
  "src/app/(app)/lab/page.tsx",
  "src/app/(app)/billing/page.tsx",
  "src/app/(app)/compliance/page.tsx",
  "src/app/(app)/admin/page.tsx",
];

for (const route of requiredRoutes) {
  assert.ok(fs.existsSync(path.join(rootDir, route)), `Missing required route: ${route}`);
}

// Clinical CDS & NEWS2 deterministic unit verification
const penAlerts = evaluateMedicationSafety(
  [
    {
      display_name: "AMOXICILLIN + CLAVULANATE 625mg",
      dose: "625 mg",
      route: "ORAL",
      frequency: "1-0-1",
      duration: "5 days",
    },
  ],
  "KNOWN",
  [{ substance: "Penicillin", severity: "SEVERE" }]
);
assert.ok(
  penAlerts.some((a) => a.category === "ALLERGY" && a.severity === "HIGH"),
  "Beta-lactam allergy must warn on Amoxicillin cross-reactivity"
);

const ddiAlerts = evaluateMedicationSafety(
  [
    { display_name: "DICLOFENAC 50mg", dose: "50 mg", route: "ORAL", frequency: "BD", duration: "3 days" },
    { display_name: "WARFARIN 5mg", dose: "5 mg", route: "ORAL", frequency: "OD", duration: "30 days" },
  ],
  "NONE_REPORTED",
  []
);
assert.ok(
  ddiAlerts.some((a) => a.category === "DDI" && a.severity === "CRITICAL"),
  "NSAID + Anticoagulant must trigger CRITICAL DDI alert"
);

const lowNews2 = calculateNews2({ rr: 16, spo2: 98, sbp: 120, pulse: 72, tempF: 98.4, avpu: "A" });
assert.equal(lowNews2.score, 0);
assert.equal(lowNews2.band, "LOW");

const highNews2 = calculateNews2({
  rr: 26,
  spo2: 90,
  onOxygen: true,
  sbp: 88,
  pulse: 132,
  tempF: 102.5,
  avpu: "V",
});
assert.ok(highNews2.score >= 7 && highNews2.band === "HIGH");

assert.equal(maskPhoneNumber("+919876543210"), "+91••••••3210");
assert.equal(maskAbhaNumber("12-3456-7890-1234"), "XX-XXXX-XXXX-1234");

console.log(
  `PASS: All ${requiredRoutes.length} routes, API_CONTRACT assertions, and CDS/NEWS2 unit checks passed.`
);
