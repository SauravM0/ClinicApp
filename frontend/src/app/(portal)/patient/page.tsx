"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  FileCode2,
  KeyRound,
  LogOut,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { ErrorBanner } from "@/components/FeedbackStates";
import type { PatientRecord } from "@/lib/types";

const LABELS = {
  en: {
    title: "Patient Health Portal",
    subtitle: "Separate Patient OTP Context • Dependent Switcher • ABHA & FHIR Bundle",
    phone: "Registered Mobile Number (+91...)",
    uhid: "Clinic UHID (e.g., ALPHA-26-...)",
    sendOtp: "Request OTP",
    verifyOtp: "Verify OTP",
  },
  hi: {
    title: "रोगी स्वास्थ्य पोर्टल",
    subtitle: "ओटीपी लॉगिन • परिवार प्रोफ़ाइल • आभा और एफएचआईआर बंडल",
    phone: "पंजीकृत मोबाइल नंबर",
    uhid: "क्लिनिक यूएचआईडी",
    sendOtp: "ओटीपी भेजें",
    verifyOtp: "ओटीपी सत्यापित करें",
  },
  mr: {
    title: "रुग्ण आरोग्य पोर्टल",
    subtitle: "ओटीपी लॉगिन • कुटुंब प्रोफाइल • आभा आणि एफएचआयआर बंडल",
    phone: "नोंदणीकृत मोबाईल क्रमांक",
    uhid: "क्लिनिक यूएचआयडी",
    sendOtp: "ओटीपी पाठवा",
    verifyOtp: "ओटीपी पडताळा",
  },
} as const;

export default function PatientPortalPage() {
  const [lang, setLang] = useState<"en" | "hi" | "mr">("en");
  const [phone, setPhone] = useState("");
  const [uhid, setUhid] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [patientToken, setPatientToken] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<PatientRecord[]>([]);
  const [abhaInput, setAbhaInput] = useState("");
  const [visitIdInput, setVisitIdInput] = useState("");
  const [artefactInput, setArtefactInput] = useState("");
  const [bundleOutput, setBundleOutput] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const t = LABELS[lang];

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.requestPatientOtp({
        phone: phone.trim(),
        uhid: uhid.trim(),
      });
      setChallengeId(res.id);
      setDevOtpHint(res.dev_otp ?? null);
      setNotice("OTP challenge issued (expires in 10 minutes).");
    } catch (err) {
      setError(err);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!challengeId) return;
    setError(null);
    try {
      const res = await apiClient.verifyPatientOtp({
        challenge_id: challengeId,
        otp: otp.trim(),
      });
      setPatientToken(res.token);
      const profs = await apiClient.listPatientProfiles(res.token);
      setProfiles(profs);
      setNotice("Authenticated into isolated Patient Portal session.");
    } catch (err) {
      setError(err);
    }
  }

  async function handleSwitchProfile(pid: string) {
    if (!patientToken) return;
    setError(null);
    try {
      await apiClient.switchPatientContext(patientToken, pid);
      setNotice(`Switched active dependent context to ${pid.slice(0, 8)}.`);
    } catch (err) {
      setError(err);
    }
  }

  async function handleVerifyAbha(e: React.FormEvent) {
    e.preventDefault();
    if (!patientToken) return;
    setError(null);
    try {
      const res = await apiClient.verifyPatientAbha(patientToken, abhaInput.trim());
      setNotice(`ABHA check response: ${JSON.stringify(res)}`);
    } catch (err) {
      setError(err);
    }
  }

  async function handleFetchBundle(e: React.FormEvent) {
    e.preventDefault();
    if (!patientToken) return;
    setError(null);
    try {
      const res = await apiClient.buildPatientAbdmBundle(patientToken, {
        visit_id: visitIdInput.trim(),
        consent_artefact_id: artefactInput.trim(),
      });
      setBundleOutput(JSON.stringify(res, null, 2));
    } catch (err) {
      setError(err);
    }
  }

  async function handleLogout() {
    if (!patientToken) return;
    try {
      await apiClient.logoutPatient(patientToken);
    } catch {
      // ignore
    } finally {
      setPatientToken(null);
      setProfiles([]);
      setChallengeId(null);
      setBundleOutput(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Link
              href="/login"
              className="rounded-lg border border-slate-300 bg-white p-2 text-slate-700 hover:bg-slate-100"
              aria-label="Back to login"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Link>
            <div>
              <h1 className="text-lg font-bold text-slate-900">{t.title}</h1>
              <p className="text-xs text-slate-600">{t.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1">
              {(["en", "hi", "mr"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={`rounded px-2.5 py-1 text-xs font-semibold uppercase ${
                    lang === code ? "bg-teal-700 text-white" : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>
            {patientToken ? (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Logout
              </button>
            ) : null}
          </div>
        </header>

        {error ? <ErrorBanner error={error} onDismiss={() => setError(null)} /> : null}
        {notice ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        ) : null}

        {!patientToken ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
            <div className="flex items-center gap-2 text-slate-900">
              <KeyRound className="h-5 w-5 text-teal-700" aria-hidden="true" />
              <h2 className="text-base font-semibold">
                Patient OTP Auth (`/patient/auth/otp/*`)
              </h2>
            </div>

            {!challengeId ? (
              <form onSubmit={(e) => void handleRequestOtp(e)} className="space-y-3">
                <label className="block text-xs font-semibold text-slate-700">
                  {t.phone}
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+919876543210"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  {t.uhid}
                  <input
                    type="text"
                    required
                    value={uhid}
                    onChange={(e) => setUhid(e.target.value)}
                    placeholder="ALPHA-26-0000001"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  {t.sendOtp}
                </button>
              </form>
            ) : (
              <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-3">
                {devOtpHint ? (
                  <p className="rounded bg-amber-50 px-3 py-1.5 font-mono text-xs text-amber-900">
                    Test-mode OTP: {devOtpHint}
                  </p>
                ) : null}
                <label className="block text-xs font-semibold text-slate-700">
                  6-Digit OTP
                  <input
                    type="text"
                    required
                    inputMode="numeric"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="6-digit OTP"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  {t.verifyOtp}
                </button>
              </form>
            )}
          </section>
        ) : (
          <div className="space-y-4">
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center gap-2 text-teal-800">
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                <h2 className="text-sm font-semibold">
                  Authorized Profiles (`GET /patient/profiles`)
                </h2>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {profiles.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 p-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900">{p.name}</p>
                      <p className="font-mono text-[11px] text-slate-600">{p.uhid}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSwitchProfile(p.id)}
                      className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                    >
                      Switch
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center gap-2 text-teal-800">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <h2 className="text-sm font-semibold">
                  ABHA Verification (`POST /patient/abha/verify`)
                </h2>
              </div>
              <form onSubmit={(e) => void handleVerifyAbha(e)} className="flex gap-2 text-xs">
                <input
                  type="text"
                  required
                  value={abhaInput}
                  onChange={(e) => setAbhaInput(e.target.value)}
                  placeholder="14-digit ABHA number"
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white"
                >
                  Verify ABHA
                </button>
              </form>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center gap-2 text-teal-800">
                <FileCode2 className="h-4 w-4" aria-hidden="true" />
                <h2 className="text-sm font-semibold">
                  Consent-Gated ABDM FHIR Bundle (`POST /patient/abdm/bundles`)
                </h2>
              </div>
              <form onSubmit={(e) => void handleFetchBundle(e)} className="grid gap-2 text-xs sm:grid-cols-3">
                <input
                  type="text"
                  required
                  value={visitIdInput}
                  onChange={(e) => setVisitIdInput(e.target.value)}
                  placeholder="Visit UUID"
                  className="rounded border border-slate-300 px-2.5 py-1.5"
                />
                <input
                  type="text"
                  required
                  value={artefactInput}
                  onChange={(e) => setArtefactInput(e.target.value)}
                  placeholder="Consent Artefact ID"
                  className="rounded border border-slate-300 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  className="rounded bg-teal-700 px-3 py-1.5 font-semibold text-white"
                >
                  Fetch FHIR Bundle
                </button>
              </form>
              {bundleOutput ? (
                <pre className="max-h-52 overflow-auto rounded bg-slate-950 p-3 font-mono text-[10px] text-emerald-300">
                  {bundleOutput}
                </pre>
              ) : null}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
