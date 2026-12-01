export const ENV_CONFIG = {
  apiBaseUrl:
    process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, "") ||
    "http://localhost:4100/api/v1",
  showDevHints:
    process.env.NEXT_PUBLIC_SHOW_DEV_HINTS === "true" ||
    process.env.NODE_ENV === "development",
  defaultBranchCode: process.env.NEXT_PUBLIC_DEFAULT_BRANCH_CODE || "A1",
} as const;

export function deriveWsQueueUrl(): string {
  try {
    const u = new URL(ENV_CONFIG.apiBaseUrl);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    u.pathname = `${u.pathname.replace(/\/+$/, "")}/ws/queue`;
    return u.toString();
  } catch {
    return "ws://localhost:4100/api/v1/ws/queue";
  }
}

export const BRANCH_OPTIONS = [
  { code: "A1", label: "A1 — Alpha Central" },
  { code: "A2", label: "A2 — Alpha West" },
  { code: "B1", label: "B1 — Beta Central" },
] as const;

export const DEVELOPER_SEED_HINTS = [
  {
    role: "reception",
    label: "Alpha Reception",
    branchCode: "A1",
    email: "reception@alpha.test",
    note: "Patient registration, duplicate check, appointments, visit check-in & reassignment.",
  },
  {
    role: "doctor",
    label: "Dr. Synthetic Alpha",
    branchCode: "A1",
    email: "doctor@alpha.test",
    note: "OPD SOAP/e-Rx sign (reg SYN-ALPHA-0001), lab verify, IPD discharge.",
  },
  {
    role: "nurse",
    label: "Alpha Nurse",
    branchCode: "A1",
    email: "nurse@alpha.test",
    note: "IPD MAR administration, vitals observations & clinical care.",
  },
  {
    role: "pharmacist",
    label: "Alpha Pharmacist",
    branchCode: "A1",
    email: "pharmacist@alpha.test",
    note: "FEFO batch dispensing, Schedule H1 register & return inspection.",
  },
  {
    role: "lab_tech",
    label: "Alpha Lab Tech",
    branchCode: "A1",
    email: "lab@alpha.test",
    note: "Lab sample collection, processing & encrypted result drafts.",
  },
  {
    role: "billing",
    label: "Alpha Billing / TPA",
    branchCode: "A1",
    email: "billing@alpha.test",
    note: "GST invoices, cash/UPI orders, Tally XML export & NHCX/TPA claims.",
  },
  {
    role: "doctor",
    label: "Beta Clinic Doctor",
    branchCode: "B1",
    email: "doctor@beta.test",
    note: "Separate tenant (Beta Clinic) for cross-tenant RLS isolation checks.",
  },
] as const;
