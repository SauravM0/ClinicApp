"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  KeyRound,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { BRANCH_OPTIONS, DEVELOPER_SEED_HINTS, ENV_CONFIG } from "@/lib/config";
import { ErrorBanner } from "@/components/FeedbackStates";

export default function LoginPage() {
  const router = useRouter();
  const { login, healthStatus, refreshHealth } = useAuth();
  const [branchCode, setBranchCode] = useState<string>(ENV_CONFIG.defaultBranchCode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login({
        email: email.trim(),
        password,
        branchCode: branchCode.trim(),
      });
      router.replace("/");
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-teal-50/30 to-slate-100 p-4 sm:p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm">
              SO
            </span>
            <div>
              <h1 className="text-lg font-bold text-slate-900">SwasthyaOS Clinic & Hospital</h1>
              <p className="text-xs text-slate-600">
                API Endpoint: <code className="font-mono">{ENV_CONFIG.apiBaseUrl}</code>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
                healthStatus.ok
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                  : "border-rose-300 bg-rose-50 text-rose-900"
              }`}
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                API: {healthStatus.ok ? "ok" : "Unreachable"} (
                {healthStatus.data?.mode ?? "offline"})
              </span>
              <button
                type="button"
                onClick={() => void refreshHealth()}
                aria-label="Refresh backend health"
                className="rounded p-0.5 hover:bg-black/5"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>

            <Link
              href="/patient"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <UserCheck className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              Patient OTP Portal
            </Link>
            <Link
              href="/display/queue"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Monitor className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              Lobby TV Board
            </Link>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          <section
            aria-label="Staff Login"
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-6"
          >
            <div className="mb-5 flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-teal-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Staff Sign-In (`POST /auth/login`)
              </h2>
            </div>

            {error ? (
              <div className="mb-4">
                <ErrorBanner error={error} onDismiss={() => setError(null)} />
              </div>
            ) : null}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div>
                <label
                  htmlFor="branch-code"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Branch Code
                </label>
                <div className="flex gap-2">
                  <select
                    aria-label="Preset branch code"
                    value={BRANCH_OPTIONS.some((b) => b.code === branchCode) ? branchCode : ""}
                    onChange={(e) => {
                      if (e.target.value) setBranchCode(e.target.value);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                  >
                    {BRANCH_OPTIONS.map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                  <input
                    id="branch-code"
                    type="text"
                    required
                    value={branchCode}
                    onChange={(e) => setBranchCode(e.target.value)}
                    placeholder="e.g., A1"
                    className="w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="staff-email"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Staff Email
                </label>
                <input
                  id="staff-email"
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="doctor@alpha.test"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                />
              </div>

              <div>
                <label
                  htmlFor="staff-password"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Password
                </label>
                <input
                  id="staff-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter local DEMO_PASSWORD or staff password"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {submitting ? "Authenticating..." : "Sign In (8h Session)"}
              </button>
            </form>

            <div className="mt-5 flex items-start gap-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
              <p>
                Zero clinical PHI is stored in browser storage. Branch & role authorization is
                resolved server-side via <code className="font-mono">GET /context</code>.
              </p>
            </div>
          </section>

          <section
            aria-label="Developer Seed Hints"
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-6"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-amber-600" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-900">
                  Developer Synthetic Seed Personas
                </h2>
              </div>
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                Non-Prod Only
              </span>
            </div>

            {ENV_CONFIG.showDevHints ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">
                  Click any synthetic account from <code className="font-mono">backend/scripts/setup.mjs</code>{" "}
                  to prefill <code className="font-mono">email</code> and{" "}
                  <code className="font-mono">branchCode</code>. No passwords are embedded; read{" "}
                  <code className="font-mono">DEMO_PASSWORD</code> from your local{" "}
                  <code className="font-mono">backend/.env</code>.
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {DEVELOPER_SEED_HINTS.map((hint) => (
                    <button
                      key={`${hint.branchCode}-${hint.email}`}
                      type="button"
                      onClick={() => {
                        setBranchCode(hint.branchCode);
                        setEmail(hint.email);
                      }}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-teal-400 hover:bg-teal-50/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">{hint.label}</span>
                        <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-700">
                          {hint.role} ({hint.branchCode})
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-teal-800">{hint.email}</p>
                      <p className="mt-1 text-[11px] text-slate-600">{hint.note}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Developer seed hints are disabled in production mode.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
