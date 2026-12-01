"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BedDouble,
  Building2,
  ClipboardList,
  Command,
  CreditCard,
  Eye,
  EyeOff,
  FlaskConical,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Monitor,
  Pill,
  Settings,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { BRANCH_OPTIONS } from "@/lib/config";
import type { StaffRole } from "@/lib/types";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: StaffRole[];
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/dashboard",
    label: "Command Center",
    icon: LayoutDashboard,
    roles: ["admin", "reception", "doctor", "nurse", "pharmacist", "lab_tech", "billing"],
  },
  {
    href: "/reception",
    label: "Reception & Visits",
    icon: ClipboardList,
    roles: ["reception", "nurse", "doctor", "admin"],
  },
  {
    href: "/opd",
    label: "Doctor OPD Console",
    icon: Stethoscope,
    roles: ["doctor", "nurse", "admin"],
  },
  {
    href: "/ipd",
    label: "IPD Wards & MAR",
    icon: BedDouble,
    roles: ["doctor", "nurse", "reception", "billing", "admin"],
  },
  {
    href: "/pharmacy",
    label: "Pharmacy & FEFO",
    icon: Pill,
    roles: ["pharmacist", "billing", "admin"],
  },
  {
    href: "/lab",
    label: "Lab & Diagnostics",
    icon: FlaskConical,
    roles: ["lab_tech", "doctor", "nurse", "admin"],
  },
  {
    href: "/billing",
    label: "Billing, GST & Tally",
    icon: CreditCard,
    roles: ["billing", "reception", "pharmacist", "admin"],
  },
  {
    href: "/compliance",
    label: "DPDP, Audit & ABDM",
    icon: ShieldCheck,
    roles: ["admin", "reception", "doctor", "nurse", "billing"],
  },
  {
    href: "/admin",
    label: "Admin & Analytics",
    icon: Settings,
    roles: ["admin", "reception", "doctor", "billing"],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    email,
    context,
    isOnline,
    healthStatus,
    login,
    logout,
    hasRole,
    privacyMasked,
    setPrivacyMasked,
  } = useAuth();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [targetBranch, setTargetBranch] = useState(context?.branch_code || "A1");
  const [reauthPassword, setReauthPassword] = useState("");
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [screenLocked, setScreenLocked] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const visibleItems = NAV_ITEMS.filter((item) => hasRole(item.roles));

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
        setCmdQuery("");
      } else if (e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPrivacyMasked((v) => !v);
      } else if (e.altKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        setScreenLocked(true);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setPrivacyMasked]);

  async function handleUnlockScreen(e: React.FormEvent) {
    e.preventDefault();
    if (!email) return;
    setUnlocking(true);
    setUnlockError(null);
    try {
      await login({
        email,
        password: unlockPassword,
        branchCode: context?.branch_code || "A1",
      });
      setUnlockPassword("");
      setScreenLocked(false);
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : "Invalid password");
    } finally {
      setUnlocking(false);
    }
  }

  async function handleBranchReauth(e: React.FormEvent) {
    e.preventDefault();
    if (!email) return;
    setSwitching(true);
    setSwitchError(null);
    try {
      await login({
        email,
        password: reauthPassword,
        branchCode: targetBranch,
      });
      setReauthPassword("");
      setBranchModalOpen(false);
    } catch (err) {
      setSwitchError(
        err instanceof Error ? err.message : "Failed to switch branch context"
      );
    } finally {
      setSwitching(false);
    }
  }

  async function handleLogout() {
    await logout();
    router.replace("/login");
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-teal-700 focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
        <div className="flex h-14 items-center justify-between gap-3 px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <Link href="/dashboard" className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-xs font-bold text-white">
                SO
              </span>
              <span className="hidden text-sm font-bold tracking-tight text-slate-900 sm:inline">
                {context?.clinic || "SwasthyaOS"}
              </span>
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => {
                setTargetBranch(context?.branch_code || "A1");
                setBranchModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:border-teal-400 hover:bg-teal-50/40"
            >
              <Building2 className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              <span>
                {context ? `${context.branch} (${context.branch_code})` : "Select Branch"}
              </span>
            </button>

            <div
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                isOnline && healthStatus.ok
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : !isOnline
                    ? "border-amber-300 bg-amber-50 text-amber-900"
                    : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {isOnline ? (
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {!isOnline
                  ? "Offline (Mutations Blocked)"
                  : healthStatus.ok
                    ? "API Live"
                    : "API Unreachable"}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setCmdQuery("");
                setCmdOpen(true);
              }}
              aria-label="Open quick command palette"
              className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-teal-400 md:inline-flex"
            >
              <Command className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              <span>Jump</span>
              <kbd className="rounded bg-white px-1 py-0.5 font-mono text-[10px] text-slate-500 border border-slate-200">
                Ctrl+K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setPrivacyMasked((v) => !v)}
              aria-label={privacyMasked ? "Unmask patient PII" : "Mask patient PII"}
              title="Toggle PII Masking (Alt+P)"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium ${
                privacyMasked
                  ? "border-amber-300 bg-amber-50 text-amber-900"
                  : "border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {privacyMasked ? (
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              )}
              <span className="hidden xl:inline">{privacyMasked ? "PII Masked" : "PII Visible"}</span>
            </button>

            <button
              type="button"
              onClick={() => setScreenLocked(true)}
              aria-label="Lock counter screen"
              title="Lock workstation screen (Alt+L)"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Lock className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              <span className="hidden xl:inline">Lock</span>
            </button>

            <Link
              href="/display/queue"
              target="_blank"
              className="hidden items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 md:inline-flex"
            >
              <Monitor className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              Lobby TV
            </Link>

            <Link
              href="/patient"
              className="hidden items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 md:inline-flex"
            >
              <UserCheck className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              Patient Portal
            </Link>

            <div className="hidden items-center gap-2 border-l border-slate-200 pl-3 sm:flex">
              <div className="text-right">
                <p className="text-xs font-semibold text-slate-900">{email || "Staff"}</p>
                <p className="text-[10px] uppercase tracking-wider text-slate-500">
                  {context?.role || "—"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                aria-label="Sign out"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-rose-700"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="flex">
        <aside
          aria-label="Primary Workspace Navigation"
          className={`${
            mobileOpen ? "fixed inset-y-14 left-0 z-40 block w-64 shadow-xl" : "hidden"
          } shrink-0 border-r border-slate-200 bg-white lg:sticky lg:top-14 lg:block lg:h-[calc(100vh-3.5rem)] lg:w-60 print:hidden`}
        >
          <nav className="flex h-full flex-col justify-between p-3">
            <ul className="space-y-1">
              {visibleItems.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                        active
                          ? "bg-teal-50 text-teal-900"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 ${active ? "text-teal-700" : "text-slate-500"}`}
                        aria-hidden="true"
                      />
                      <span>{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>

            <div className="space-y-2 border-t border-slate-200 pt-3">
              <div className="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-600">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <Activity className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  <span>Runtime Mode</span>
                </div>
                <p className="mt-1 font-mono text-[10px]">
                  {healthStatus.data?.mode || "unknown"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 sm:hidden"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign out
              </button>
            </div>
          </nav>
        </aside>

        <main id="main-content" className="min-w-0 flex-1 p-4 lg:p-6 print:p-0">
          {children}
        </main>
      </div>

      {/* Branch Switch Re-Auth Modal (per API_CONTRACT: branch changes require new login) */}
      {branchModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="branch-switch-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="branch-switch-title" className="text-base font-bold text-slate-900">
              Switch Permitted Clinic Branch
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Per the API contract, branch switches issue a fresh server session via{" "}
              <code className="font-mono">POST /auth/login</code>.
            </p>
            {switchError ? (
              <p className="mt-3 rounded bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {switchError}
              </p>
            ) : null}
            <form onSubmit={(e) => void handleBranchReauth(e)} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Target Branch Code
                </label>
                <select
                  aria-label="Target branch code"
                  value={targetBranch}
                  onChange={(e) => setTargetBranch(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {BRANCH_OPTIONS.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Confirm Password for {email}
                </label>
                <input
                  type="password"
                  required
                  value={reauthPassword}
                  onChange={(e) => setReauthPassword(e.target.value)}
                  placeholder="Enter staff password"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBranchModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={switching}
                  className="rounded-lg bg-teal-700 px-4 py-1.5 font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {switching ? "Switching..." : "Authenticate Branch"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Quick Command Palette (Ctrl+K) */}
      {cmdOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Command Palette"
          onClick={() => setCmdOpen(false)}
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-20"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
              <Command className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <input
                type="text"
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const first = visibleItems.find((it) =>
                      it.label.toLowerCase().includes(cmdQuery.trim().toLowerCase())
                    );
                    if (first) {
                      setCmdOpen(false);
                      router.push(first.href);
                    }
                  }
                }}
                placeholder="Jump to workspace module (e.g., OPD, Lab, Billing, Pharmacy)..."
                aria-label="Command palette search"
                className="flex-1 text-sm outline-none"
              />
              <button
                type="button"
                onClick={() => setCmdOpen(false)}
                className="rounded px-2 py-0.5 text-xs text-slate-500 hover:bg-slate-100"
              >
                Esc
              </button>
            </div>
            <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto text-xs">
              {visibleItems
                .filter((it) =>
                  it.label.toLowerCase().includes(cmdQuery.trim().toLowerCase())
                )
                .map((it) => {
                  const Icon = it.icon;
                  return (
                    <li key={it.href}>
                      <button
                        type="button"
                        onClick={() => {
                          setCmdOpen(false);
                          router.push(it.href);
                        }}
                        className="flex w-full items-center justify-between px-2.5 py-2 hover:bg-teal-50 rounded"
                      >
                        <span className="flex items-center gap-2 font-semibold text-slate-800">
                          <Icon className="h-4 w-4 text-teal-700" aria-hidden="true" />
                          {it.label}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">{it.href}</span>
                      </button>
                    </li>
                  );
                })}
            </ul>
            <p className="text-[10px] text-slate-500">
              Shortcuts: <code className="font-mono">Ctrl+K</code> Jump •{" "}
              <code className="font-mono">Alt+P</code> Toggle PII Mask •{" "}
              <code className="font-mono">Alt+L</code> Lock Screen
            </p>
          </div>
        </div>
      ) : null}

      {/* NABH / DPDP Workstation Lock Screen */}
      {screenLocked ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Workstation Locked"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-2 text-teal-800">
              <Lock className="h-5 w-5" aria-hidden="true" />
              <h2 className="text-base font-bold">Clinic Counter Locked</h2>
            </div>
            <p className="text-xs text-slate-600">
              Session paused for <strong>{email}</strong> ({context?.branch_code}). Enter password
              to unlock without losing draft state.
            </p>
            {unlockError ? (
              <p className="rounded bg-rose-50 px-3 py-1.5 text-xs text-rose-800">{unlockError}</p>
            ) : null}
            <form onSubmit={(e) => void handleUnlockScreen(e)} className="space-y-3 text-xs">
              <input
                type="password"
                required
                autoFocus
                value={unlockPassword}
                onChange={(e) => setUnlockPassword(e.target.value)}
                placeholder="Re-enter password to unlock"
                aria-label="Unlock password"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Sign Out Instead
                </button>
                <button
                  type="submit"
                  disabled={unlocking}
                  className="rounded-lg bg-teal-700 px-4 py-1.5 font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {unlocking ? "Verifying..." : "Unlock"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
