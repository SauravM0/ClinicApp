/**
 * Non-PHI Connectivity & Safety Guard
 *
 * Per docs/03_SYSTEM_ARCH.md (§1.1, §1.2) and docs/05_EXECUTIVE_PRD.md:
 * - Ordinary browser storage (localStorage / IndexedDB / Service Worker caches) MUST NEVER persist clinical PHI.
 * - Offline clinical drafts & TMP-<device-id>-<counter> tokens require an enrolled Windows SQLite WAL bridge.
 * - Final e-Rx sign-off, lab verify, pharmacy FEFO dispense, finalized GST invoices, and payment capture
 *   are strictly server-authoritative and blocked when offline.
 */

export type ConnectivityState = "ONLINE" | "OFFLINE";

export const OFFLINE_PROHIBITED_ACTIONS = [
  "SIGN_PRESCRIPTION",
  "VERIFY_LAB_RESULT",
  "DISPENSE_PHARMACY_BATCH",
  "FINALIZE_GST_INVOICE",
  "CAPTURE_PAYMENT",
  "ADMIT_OR_TRANSFER_BED",
] as const;

export type ProhibitedOfflineAction = (typeof OFFLINE_PROHIBITED_ACTIONS)[number];

export function isActionBlockedOffline(
  isOnline: boolean,
  action: ProhibitedOfflineAction
): { blocked: boolean; message?: string } {
  if (isOnline) return { blocked: false };
  return {
    blocked: true,
    message: `Action "${action}" requires live server authorization and cannot execute while offline. Reconnect or use enrolled clinic workstation bridge for drafts only.`,
  };
}
